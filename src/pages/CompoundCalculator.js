import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { getTrades } from '../services/api';
import { jsPDF } from 'jspdf';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import './CompoundCalculator.css';

const STORAGE_KEY = 'compound_calculator_v3';
const OLD_STORAGE_KEY = 'compound_calculator_v2';
const DEFAULT_RISK = 3;

const generateId = () =>
  `acct_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const TIME_RANGES = [
  { label: '7 Days', value: '7days' },
  { label: '30 Days', value: '30days' },
  { label: '3 Months', value: '3months' },
  { label: '6 Months', value: '6months' },
  { label: '1 Year', value: '1year' },
  { label: 'All Time', value: 'all' },
  { label: 'Custom', value: 'custom' },
];

const DEFAULT_STATE = {
  accounts: [],
  selectedAccountId: null,
};

// Load state with migration from v2
const loadState = () => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && Array.isArray(parsed.accounts)) return parsed;
    }
  } catch (e) {
    console.error('Load v3 failed', e);
  }
  try {
    const saved = localStorage.getItem(OLD_STORAGE_KEY);
    if (saved) {
      const old = JSON.parse(saved);
      if (old && old.capital && old.capital > 0) {
        const account = {
          id: generateId(),
          name: 'Default Account',
          capital: old.capital,
          capitalSetAt: old.capitalSetAt || new Date().toISOString(),
          defaultRiskPercent: old.defaultRiskPercent || DEFAULT_RISK,
          lastDownloadAt: old.lastDownloadAt || null,
        };
        return { accounts: [account], selectedAccountId: null };
      }
    }
  } catch (e) {
    console.error('Migration failed', e);
  }
  return { ...DEFAULT_STATE };
};

const CompoundCalculator = () => {
  const [state, setState] = useState(loadState);
  const [dbTrades, setDbTrades] = useState([]);
  const [loadingTrades, setLoadingTrades] = useState(false);

  // ==== Create account form ====
  const [newName, setNewName] = useState('');
  const [newCapital, setNewCapital] = useState('');
  const [newRisk, setNewRisk] = useState(String(DEFAULT_RISK));

  // ==== Set capital (for cleared accounts) ====
  const [setCapitalInput, setSetCapitalInput] = useState('');

  // ==== Modals ====
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showEditCapitalModal, setShowEditCapitalModal] = useState(false);
  const [showEditRiskModal, setShowEditRiskModal] = useState(false);
  const [showEditNameModal, setShowEditNameModal] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const [editingAccountId, setEditingAccountId] = useState(null);
  const [deletingAccountId, setDeletingAccountId] = useState(null);

  const [editCapitalValue, setEditCapitalValue] = useState('');
  const [editRiskValue, setEditRiskValue] = useState('');
  const [editNameValue, setEditNameValue] = useState('');

  // ==== Chart state ====
  const [chartTimeRange, setChartTimeRange] = useState('1year');
  const [chartCustomStart, setChartCustomStart] = useState('');
  const [chartCustomEnd, setChartCustomEnd] = useState('');
  const [includeAllTrades, setIncludeAllTrades] = useState(false);
  const [activeTab, setActiveTab] = useState('chart');
  const [showAllTrades, setShowAllTrades] = useState(false);

  // ==== Persist ====
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Save failed', e);
    }
  }, [state]);

  // ==== Selected account ====
  const selectedAccount = useMemo(
    () => state.accounts.find((a) => a.id === state.selectedAccountId) || null,
    [state.accounts, state.selectedAccountId]
  );

  // ==== Fetch DB trades ====
  const fetchTrades = useCallback(async () => {
    setLoadingTrades(true);
    try {
      const res = await getTrades({ limit: 0 });
      setDbTrades(res.data?.trades || []);
    } catch (err) {
      console.error('Fetch trades failed', err);
    } finally {
      setLoadingTrades(false);
    }
  }, []);

  useEffect(() => {
    fetchTrades();
    const onFocus = () => fetchTrades();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchTrades]);

  // ==== Progression computation (pure, can be used for any account) ====
  const computeProgression = useCallback(
    (account) => {
      if (!account || !account.capital || account.capital <= 0) return null;

      const riskRate = account.defaultRiskPercent / 100;
      const capitalSetDate = account.capitalSetAt
        ? new Date(account.capitalSetAt)
        : new Date();
      const capitalSetDay = new Date(capitalSetDate);
      capitalSetDay.setHours(0, 0, 0, 0);

      let filtered;
      if (includeAllTrades) {
        filtered = dbTrades;
      } else {
        filtered = dbTrades.filter((t) => {
          if (!t.date) return false;
          const d = new Date(t.date);
          if (isNaN(d)) return false;
          d.setHours(0, 0, 0, 0);
          return d >= capitalSetDay;
        });
      }

      const sorted = [...filtered].sort(
        (a, b) => new Date(a.date) - new Date(b.date)
      );

      const startDate =
        includeAllTrades && sorted.length > 0
          ? new Date(sorted[0].date)
          : capitalSetDate;

      let balance = account.capital;
      let peak = account.capital;
      let refLevel = account.capital;
      let peakRisk = account.capital * riskRate;
      let currentRisk = peakRisk;
      let allTimePeak = account.capital;
      let isStopped = false;
      let wins = 0;
      let losses = 0;

      const tradeRecords = [];

      sorted.forEach((t, i) => {
        if (isStopped) return;
        const outcome = t.outcome === 'win' ? 'win' : 'loss';
        const newBalance =
          outcome === 'win'
            ? balance + 2 * currentRisk
            : balance - currentRisk;
        const newAllTimePeak = Math.max(allTimePeak, newBalance);

        let newPeak = peak;
        let newRef = refLevel;
        let newPeakRisk = peakRisk;
        let newCurrentRisk = currentRisk;
        let rule = 'Hold';
        let newIsStopped = false;

        if (newBalance <= newAllTimePeak * 0.25) {
          newIsStopped = true;
          rule = 'HARD STOP';
        } else if (newBalance > peak) {
          newPeak = newBalance;
          newRef = newBalance;
          newPeakRisk = riskRate * newBalance;
          newCurrentRisk = newPeakRisk;
          rule = 'New Peak';
        } else if (newBalance >= refLevel * 1.25) {
          newRef = newBalance;
          newCurrentRisk = riskRate * newBalance;
          rule = '25% Step-Up';
        } else if (newBalance <= refLevel * 0.5) {
          newPeak = newBalance;
          newRef = newBalance;
          newPeakRisk = riskRate * newBalance;
          newCurrentRisk = newPeakRisk;
          rule = '-50% Reset';
        }

        if (outcome === 'win') wins++;
        else losses++;

        tradeRecords.push({
          index: i + 1,
          date: t.date,
          pair: t.pair || '',
          outcome,
          event: outcome === 'win' ? 'Win +2R' : 'Loss -1R',
          balance: newBalance,
          peak: newPeak,
          refLevel: newRef,
          peakRisk: newPeakRisk,
          currentRisk: newCurrentRisk,
          rule,
        });

        balance = newBalance;
        peak = newPeak;
        refLevel = newRef;
        peakRisk = newPeakRisk;
        currentRisk = newCurrentRisk;
        allTimePeak = newAllTimePeak;
        isStopped = newIsStopped;
      });

      const total = tradeRecords.length;
      const winPct = total > 0 ? (wins / total) * 100 : 0;
      const lossPct = total > 0 ? (losses / total) * 100 : 0;
      const currentRiskPct = balance > 0 ? (currentRisk / balance) * 100 : 0;

      return {
        trades: tradeRecords,
        balance,
        peak,
        refLevel,
        peakRisk,
        currentRisk,
        allTimePeak,
        isStopped,
        startDate,
        capitalSetDate,
        stats: { total, wins, losses, winPct, lossPct, currentRiskPct },
      };
    },
    [dbTrades, includeAllTrades]
  );

  const progression = useMemo(
    () => computeProgression(selectedAccount),
    [computeProgression, selectedAccount]
  );

  // ==== Chart data ====
  const chartData = useMemo(() => {
    if (!progression || !selectedAccount) return [];
    const points = [
      { date: progression.startDate, balance: selectedAccount.capital },
      ...progression.trades.map((t) => ({
        date: new Date(t.date),
        balance: t.balance,
      })),
    ];

    const now = new Date();
    let startDate = null;
    let endDate = null;
    switch (chartTimeRange) {
      case '7days':
        startDate = new Date(now.getTime() - 7 * 86400000);
        break;
      case '30days':
        startDate = new Date(now.getTime() - 30 * 86400000);
        break;
      case '3months':
        startDate = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate());
        break;
      case '6months':
        startDate = new Date(now.getFullYear(), now.getMonth() - 6, now.getDate());
        break;
      case '1year':
        startDate = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
        break;
      case 'custom':
        if (chartCustomStart) startDate = new Date(chartCustomStart);
        if (chartCustomEnd) endDate = new Date(chartCustomEnd);
        break;
      default:
        break;
    }

    let filtered = points;
    if (startDate) filtered = filtered.filter((p) => p.date >= startDate);
    if (endDate) {
      endDate.setHours(23, 59, 59, 999);
      filtered = filtered.filter((p) => p.date <= endDate);
    }

    const shortFormat =
      chartTimeRange === '7days' ||
      chartTimeRange === '30days' ||
      chartTimeRange === 'custom';

    return filtered.map((p) => ({
      date: p.date.getTime(),
      label: p.date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: shortFormat ? undefined : '2-digit',
      }),
      balance: parseFloat(p.balance.toFixed(2)),
    }));
  }, [progression, chartTimeRange, chartCustomStart, chartCustomEnd, selectedAccount]);

  // ==== Helpers ====
  const formatDate = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d)) return '—';
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  // ==== Download check for a specific account ====
  const accountNeedsDownload = useCallback(
    (account) => {
      if (!account) return false;
      const prog = computeProgression(account);
      if (!prog || prog.trades.length === 0) return false;
      if (!account.lastDownloadAt) return true;
      const last = prog.trades[prog.trades.length - 1];
      return new Date(last.date) > new Date(account.lastDownloadAt);
    },
    [computeProgression]
  );

  // ==== Download PDF for a specific account ====
  const downloadPDFForAccount = useCallback(
    (account) => {
      const prog = computeProgression(account);
      if (!prog || prog.trades.length === 0) {
        alert('No trades to download for this account');
        return;
      }

      const pdf = new jsPDF('l', 'mm', 'a4');
      pdf.setFontSize(16);
      pdf.text(`Compound Calculator — ${account.name}`, 14, 18);
      pdf.setFontSize(10);
      pdf.text(`Starting Capital: $${account.capital.toFixed(2)}`, 14, 26);
      pdf.text(`Default Risk %: ${account.defaultRiskPercent}%`, 14, 32);
      pdf.text(`Total Trades: ${prog.trades.length}`, 14, 38);
      pdf.text(`Final Balance: $${prog.balance.toFixed(2)}`, 14, 44);
      pdf.text(`Generated: ${new Date().toLocaleString()}`, 14, 50);

      const cols = [
        { title: '#', x: 12 },
        { title: 'Date', x: 22 },
        { title: 'Event', x: 48 },
        { title: 'Balance', x: 75 },
        { title: 'Peak', x: 105 },
        { title: 'Ref Level', x: 135 },
        { title: 'Peak $ Risk', x: 168 },
        { title: 'Current $ Risk', x: 200 },
        { title: 'Rule', x: 235 },
      ];

      let y = 60;
      pdf.setFontSize(8);
      pdf.setFont(undefined, 'bold');
      cols.forEach((c) => pdf.text(c.title, c.x, y));
      pdf.setFont(undefined, 'normal');
      y += 6;

      prog.trades.forEach((t) => {
        if (y > 195) {
          pdf.addPage();
          y = 20;
          pdf.setFont(undefined, 'bold');
          cols.forEach((c) => pdf.text(c.title, c.x, y));
          pdf.setFont(undefined, 'normal');
          y += 6;
        }
        pdf.text(String(t.index), cols[0].x, y);
        pdf.text(formatDate(t.date), cols[1].x, y);
        pdf.text(t.event, cols[2].x, y);
        pdf.text(`$${t.balance.toFixed(2)}`, cols[3].x, y);
        pdf.text(`$${t.peak.toFixed(2)}`, cols[4].x, y);
        pdf.text(`$${t.refLevel.toFixed(2)}`, cols[5].x, y);
        pdf.text(`$${t.peakRisk.toFixed(2)}`, cols[6].x, y);
        pdf.text(`$${t.currentRisk.toFixed(2)}`, cols[7].x, y);
        pdf.text(t.rule, cols[8].x, y);
        y += 5;
      });

      const safeName = account.name.replace(/[^a-z0-9]/gi, '_');
      pdf.save(
        `compound-${safeName}-${new Date().toISOString().slice(0, 10)}.pdf`
      );

      setState((prev) => ({
        ...prev,
        accounts: prev.accounts.map((a) =>
          a.id === account.id
            ? { ...a, lastDownloadAt: new Date().toISOString() }
            : a
        ),
      }));
    },
    [computeProgression]
  );

  // ==== Create account ====
  const handleCreateAccount = () => {
    const capital = parseFloat(newCapital);
    const risk = parseFloat(newRisk);
    if (!capital || capital <= 0 || isNaN(capital)) {
      alert('Please enter a valid capital amount (greater than 0)');
      return;
    }
    if (!risk || risk <= 0 || risk > 100 || isNaN(risk)) {
      alert('Please enter a valid risk % (between 0 and 100)');
      return;
    }
    const name = newName.trim() || `Account ${state.accounts.length + 1}`;
    const account = {
      id: generateId(),
      name,
      capital,
      capitalSetAt: new Date().toISOString(),
      defaultRiskPercent: risk,
      lastDownloadAt: null,
    };
    setState((prev) => ({
      accounts: [...prev.accounts, account],
      selectedAccountId: account.id,
    }));
    setNewName('');
    setNewCapital('');
    setNewRisk(String(DEFAULT_RISK));
  };

  // ==== Select account ====
  const handleSelectAccount = (id) => {
    setState((prev) => ({ ...prev, selectedAccountId: id }));
    setActiveTab('chart');
    setShowAllTrades(false);
  };

  // ==== Back to list ====
  const handleBackToAccounts = () => {
    setState((prev) => ({ ...prev, selectedAccountId: null }));
  };

  // ==== Rename ====
  const handleRenameClick = (account) => {
    setEditingAccountId(account.id);
    setEditNameValue(account.name);
    setShowEditNameModal(true);
  };

  const handleRenameSubmit = () => {
    const newNameVal = editNameValue.trim();
    if (!newNameVal) {
      alert('Name cannot be empty');
      return;
    }
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((a) =>
        a.id === editingAccountId ? { ...a, name: newNameVal } : a
      ),
    }));
    setShowEditNameModal(false);
    setEditingAccountId(null);
    setEditNameValue('');
  };

  // ==== Edit capital ====
  const handleEditCapitalClick = () => {
    if (!selectedAccount) return;
    if (accountNeedsDownload(selectedAccount)) {
      if (
        window.confirm(
          'You have new trades that have not been downloaded. Download the PDF first?'
        )
      ) {
        downloadPDFForAccount(selectedAccount);
      }
      return;
    }
    setEditCapitalValue(String(selectedAccount.capital));
    setShowEditCapitalModal(true);
  };

  const handleEditCapitalSubmit = () => {
    const newCap = parseFloat(editCapitalValue);
    if (!newCap || newCap <= 0 || isNaN(newCap)) {
      alert('Please enter a valid capital amount');
      return;
    }
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((a) =>
        a.id === selectedAccount.id
          ? {
              ...a,
              capital: newCap,
              // Keep capitalSetAt so historical trade range is preserved
              capitalSetAt: a.capitalSetAt || new Date().toISOString(),
            }
          : a
      ),
    }));
    setShowEditCapitalModal(false);
    setEditCapitalValue('');
  };

  // ==== Edit risk ====
  const handleEditRiskClick = () => {
    if (!selectedAccount) return;
    if (accountNeedsDownload(selectedAccount)) {
      if (
        window.confirm(
          'You have new trades that have not been downloaded. Download the PDF first?'
        )
      ) {
        downloadPDFForAccount(selectedAccount);
      }
      return;
    }
    setEditRiskValue(String(selectedAccount.defaultRiskPercent));
    setShowEditRiskModal(true);
  };

  const handleEditRiskSubmit = () => {
    const newR = parseFloat(editRiskValue);
    if (!newR || newR <= 0 || newR > 100 || isNaN(newR)) {
      alert('Please enter a valid risk % (between 0 and 100)');
      return;
    }
    const confirmed = window.confirm(
      `Change default risk from ${selectedAccount.defaultRiskPercent}% to ${newR}%?\n\n⚠️ All trade progression will be recalculated using the new risk percentage. Continue?`
    );
    if (!confirmed) return;
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((a) =>
        a.id === selectedAccount.id
          ? { ...a, defaultRiskPercent: newR }
          : a
      ),
    }));
    setShowEditRiskModal(false);
    setEditRiskValue('');
  };

  // ==== Clear / Reset ====
  const handleClearClick = () => {
    if (!selectedAccount) return;
    if (accountNeedsDownload(selectedAccount)) {
      if (
        window.confirm(
          'You have new trades that have not been downloaded. Download the PDF first?'
        )
      ) {
        downloadPDFForAccount(selectedAccount);
      }
      return;
    }
    setShowClearConfirm(true);
  };

  const handleClearConfirm = () => {
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((a) =>
        a.id === selectedAccount.id
          ? {
              ...a,
              capital: 0,
              capitalSetAt: null,
              lastDownloadAt: null,
            }
          : a
      ),
    }));
    setShowClearConfirm(false);
  };

  // ==== Set capital (for cleared account) ====
  const handleSetCapitalForAccount = () => {
    const cap = parseFloat(setCapitalInput);
    if (!cap || cap <= 0 || isNaN(cap)) {
      alert('Please enter a valid capital amount (greater than 0)');
      return;
    }
    setState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((a) =>
        a.id === selectedAccount.id
          ? {
              ...a,
              capital: cap,
              capitalSetAt: new Date().toISOString(),
              lastDownloadAt: null,
            }
          : a
      ),
    }));
    setSetCapitalInput('');
  };

  // ==== Delete account ====
  const handleDeleteClick = (account) => {
    if (accountNeedsDownload(account)) {
      if (
        window.confirm(
          `"${account.name}" has trades that have not been downloaded. Download the PDF first?`
        )
      ) {
        downloadPDFForAccount(account);
      }
      return;
    }
    setDeletingAccountId(account.id);
    setShowDeleteConfirm(true);
  };

  const handleDeleteConfirm = () => {
    setState((prev) => {
      const newAccounts = prev.accounts.filter(
        (a) => a.id !== deletingAccountId
      );
      return {
        accounts: newAccounts,
        selectedAccountId:
          prev.selectedAccountId === deletingAccountId
            ? null
            : prev.selectedAccountId,
      };
    });
    setShowDeleteConfirm(false);
    setDeletingAccountId(null);
  };

  // ==== Table data ====
  const reversedTrades = progression ? [...progression.trades].reverse() : [];
  const tradesToShow = showAllTrades
    ? reversedTrades
    : reversedTrades.slice(0, 20);

  const stats = progression?.stats || {
    total: 0,
    wins: 0,
    losses: 0,
    winPct: 0,
    lossPct: 0,
    currentRiskPct: 0,
  };

  const deletingAccount = state.accounts.find(
    (a) => a.id === deletingAccountId
  );

  // =============================================================
  // RENDER
  // =============================================================
  return (
    <div className="compound-calculator">
      {/* Header */}
      <div className="cc-header">
        <div>
          {selectedAccount ? (
            <>
              <div className="cc-header-title-row">
                <button
                  className="cc-back-btn"
                  onClick={handleBackToAccounts}
                  title="Back to accounts"
                >
                  ←
                </button>
                <h2>{selectedAccount.name}</h2>
                <button
                  className="cc-inline-edit-btn"
                  onClick={() => handleRenameClick(selectedAccount)}
                  title="Rename account"
                >
                  ✏️
                </button>
              </div>
              <p className="cc-subtitle">
                Peak-Locked Risk with Half-Reset — auto-calculated from your
                recorded trades
              </p>
            </>
          ) : (
            <>
              <h2>Compound Calculator</h2>
              <p className="cc-subtitle">
                Manage multiple capital accounts and track compounding
                progression from your recorded trades
              </p>
            </>
          )}
        </div>
        {selectedAccount && (
          <button
            className="cc-refresh-btn"
            onClick={fetchTrades}
            disabled={loadingTrades}
            title="Refresh data from database"
          >
            {loadingTrades ? '⏳ Refreshing…' : '🔄 Refresh Data'}
          </button>
        )}
      </div>

      {/* ============ ACCOUNT LIST VIEW ============ */}
      {!selectedAccount && (
        <>
          {state.accounts.length > 0 && (
            <div className="cc-section">
              <div className="cc-accounts-header">
                <h3>Your Accounts</h3>
                <span className="cc-accounts-count">
                  {state.accounts.length}{' '}
                  {state.accounts.length === 1 ? 'account' : 'accounts'}
                </span>
              </div>
              <div className="cc-account-list">
                {state.accounts.map((account) => (
                  <div key={account.id} className="cc-account-card">
                    <div className="cc-account-card-header">
                      <div className="cc-account-card-title">
                        <span className="cc-account-icon">💰</span>
                        <h4>{account.name}</h4>
                        <button
                          className="cc-inline-edit-btn"
                          onClick={() => handleRenameClick(account)}
                          title="Rename account"
                        >
                          ✏️
                        </button>
                      </div>
                    </div>
                    <div className="cc-account-card-body">
                      <div className="cc-account-stat">
                        <span className="cc-account-stat-label">Capital</span>
                        <span className="cc-account-stat-value">
                          {account.capital && account.capital > 0
                            ? `$${account.capital.toFixed(2)}`
                            : 'Not Set'}
                        </span>
                      </div>
                      <div className="cc-account-stat">
                        <span className="cc-account-stat-label">Risk %</span>
                        <span className="cc-account-stat-value">
                          {account.defaultRiskPercent}%
                        </span>
                      </div>
                      <div className="cc-account-stat">
                        <span className="cc-account-stat-label">Created</span>
                        <span className="cc-account-stat-value">
                          {formatDate(account.capitalSetAt)}
                        </span>
                      </div>
                    </div>
                    <div className="cc-account-card-actions">
                      <button
                        className="cc-account-open-btn"
                        onClick={() => handleSelectAccount(account.id)}
                      >
                        Open →
                      </button>
                      <button
                        className="cc-account-delete-btn"
                        onClick={() => handleDeleteClick(account)}
                        title="Delete account"
                      >
                        🗑️
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Create new account form */}
          <div className="cc-section cc-create-account-section">
            <h3>Create New Account</h3>
            <p className="cc-create-account-note">
              Enter your starting capital and preferred risk %. Trades from
              your journal will be calculated from the moment this account is
              created.
            </p>
            <div className="cc-create-account-form">
              <div className="cc-form-group">
                <label>Account Name (optional)</label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={`Account ${state.accounts.length + 1}`}
                />
              </div>
              <div className="cc-form-group">
                <label>Starting Capital ($)</label>
                <input
                  type="number"
                  value={newCapital}
                  onChange={(e) => setNewCapital(e.target.value)}
                  placeholder="e.g., 100"
                />
              </div>
              <div className="cc-form-group">
                <label>Default Risk %</label>
                <input
                  type="number"
                  value={newRisk}
                  onChange={(e) => setNewRisk(e.target.value)}
                  step="0.5"
                  min="0.1"
                  max="100"
                />
              </div>
              <button
                className="cc-create-account-btn"
                onClick={handleCreateAccount}
              >
                Create Account
              </button>
            </div>
          </div>
        </>
      )}

      {/* ============ SELECTED ACCOUNT VIEW ============ */}
      {selectedAccount && !selectedAccount.capital && (
        <div className="set-capital-section">
          <div className="set-capital-icon">💰</div>
          <h3>Set Starting Capital for "{selectedAccount.name}"</h3>
          <p className="set-capital-note">
            This account is currently cleared. Enter a new starting capital to
            begin tracking.
          </p>
          <div className="set-capital-form">
            <input
              type="number"
              value={setCapitalInput}
              onChange={(e) => setSetCapitalInput(e.target.value)}
              placeholder="Enter capital amount (e.g., 100)"
              className="capital-input"
              onKeyDown={(e) =>
                e.key === 'Enter' && handleSetCapitalForAccount()
              }
            />
            <button
              className="set-capital-btn"
              onClick={handleSetCapitalForAccount}
            >
              Set Capital
            </button>
          </div>
        </div>
      )}

      {selectedAccount && selectedAccount.capital > 0 && (
        <>
          {/* SECTION 1: CAPITAL & RISK OVERVIEW */}
          <div className="cc-section">
            <div className="cc-stat-grid">
              <div className="cc-stat-card">
                <div className="cc-stat-label">Current Capital</div>
                <div className="cc-stat-value">
                  ${selectedAccount.capital?.toFixed(2)}
                </div>
              </div>
              <div className="cc-stat-card accent">
                <div className="cc-stat-label">Current Balance</div>
                <div className="cc-stat-value accent">
                  ${progression?.balance?.toFixed(2) ?? '0.00'}
                </div>
              </div>
              <div className="cc-stat-card">
                <div className="cc-stat-label">Default Risk %</div>
                <div className="cc-stat-value">
                  {selectedAccount.defaultRiskPercent}%
                </div>
              </div>
              <div className="cc-stat-card">
                <div className="cc-stat-label">Current Risk %</div>
                <div
                  className={`cc-stat-value ${
                    stats.currentRiskPct > selectedAccount.defaultRiskPercent
                      ? 'warn'
                      : 'good'
                  }`}
                >
                  {stats.currentRiskPct.toFixed(2)}%
                </div>
              </div>
            </div>
            <div className="cc-action-row">
              <button
                className="cc-action-btn cc-edit-btn"
                onClick={handleEditCapitalClick}
              >
                ✏️ Edit Capital
              </button>
              <button
                className="cc-action-btn cc-risk-btn"
                onClick={handleEditRiskClick}
              >
                ⚙️ Edit Default Risk
              </button>
              <button
                className="cc-action-btn cc-clear-btn"
                onClick={handleClearClick}
              >
                🗑️ Clear / Reset
              </button>
            </div>
          </div>

          {/* SECTION 2: RISK + STATS */}
          <div className="cc-section">
            <div className="cc-stat-grid">
              <div className="cc-stat-card risk-highlight">
                <div className="cc-stat-label">Current Risk $ (Next Trade)</div>
                <div className="cc-stat-value highlight">
                  ${progression?.currentRisk?.toFixed(2) ?? '0.00'}
                </div>
              </div>
              <div className="cc-stat-card">
                <div className="cc-stat-label">Trades Taken</div>
                <div className="cc-stat-value">{stats.total}</div>
              </div>
              <div className="cc-stat-card">
                <div className="cc-stat-label">Win %</div>
                <div className="cc-stat-value good">
                  {stats.winPct.toFixed(1)}%
                </div>
              </div>
              <div className="cc-stat-card">
                <div className="cc-stat-label">Loss %</div>
                <div className="cc-stat-value loss">
                  {stats.lossPct.toFixed(1)}%
                </div>
              </div>
              <button
                className="cc-rules-card"
                onClick={() => setShowRulesModal(true)}
              >
                <div className="cc-rules-icon">ℹ️</div>
                <div className="cc-rules-label">View Rules</div>
              </button>
            </div>
          </div>

          {/* HARD STOP BANNER */}
          {progression?.isStopped && (
            <div className="cc-stopped-banner">
              ⛔ HARD STOP — Balance fell to 25% of all-time peak. Review your
              trades and clear/reset to continue.
            </div>
          )}

          {/* TABS */}
          <div className="cc-tabs">
            <button
              className={`cc-tab ${activeTab === 'chart' ? 'active' : ''}`}
              onClick={() => setActiveTab('chart')}
            >
              📈 Balance Chart
            </button>
            <button
              className={`cc-tab ${activeTab === 'table' ? 'active' : ''}`}
              onClick={() => setActiveTab('table')}
            >
              📊 Trade Progression
            </button>
          </div>

          {/* TAB: CHART */}
          {activeTab === 'chart' && (
            <div className="cc-section cc-chart-section">
              <div className="cc-chart-controls">
                <div className="cc-chart-control-group">
                  <label>Time Period</label>
                  <select
                    value={chartTimeRange}
                    onChange={(e) => {
                      setChartTimeRange(e.target.value);
                      if (e.target.value !== 'custom') {
                        setChartCustomStart('');
                        setChartCustomEnd('');
                      }
                    }}
                  >
                    {TIME_RANGES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
                {chartTimeRange === 'custom' && (
                  <>
                    <div className="cc-chart-control-group">
                      <label>Start</label>
                      <input
                        type="date"
                        value={chartCustomStart}
                        onChange={(e) => setChartCustomStart(e.target.value)}
                      />
                    </div>
                    <div className="cc-chart-control-group">
                      <label>End</label>
                      <input
                        type="date"
                        value={chartCustomEnd}
                        onChange={(e) => setChartCustomEnd(e.target.value)}
                      />
                    </div>
                  </>
                )}
                <div className="cc-chart-control-group cc-checkbox-group">
                  <label>
                    <input
                      type="checkbox"
                      checked={includeAllTrades}
                      onChange={(e) => setIncludeAllTrades(e.target.checked)}
                    />
                    <span>Include trades before capital set</span>
                  </label>
                </div>
              </div>

              <div className="cc-chart-wrapper">
                {chartData.length === 0 ? (
                  <div className="cc-empty-state">
                    <div className="cc-empty-icon">📉</div>
                    <p>No trades in this period.</p>
                    <p className="cc-empty-hint">
                      {includeAllTrades
                        ? 'Record trades in your journal to see progression.'
                        : 'Enable "Include trades before capital set" to see historical trades.'}
                    </p>
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={360}>
                    <LineChart
                      data={chartData}
                      margin={{ top: 10, right: 20, left: 0, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient
                          id="balanceGradient"
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop
                            offset="0%"
                            stopColor="#4fc3f7"
                            stopOpacity={0.3}
                          />
                          <stop
                            offset="100%"
                            stopColor="#4fc3f7"
                            stopOpacity={0}
                          />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#2d2d44" />
                      <XAxis
                        dataKey="label"
                        stroke="#8f9bb3"
                        style={{ fontSize: '0.75rem' }}
                        interval="preserveStartEnd"
                        minTickGap={30}
                      />
                      <YAxis
                        stroke="#8f9bb3"
                        style={{ fontSize: '0.75rem' }}
                        tickFormatter={(v) => `$${v}`}
                        domain={['auto', 'auto']}
                      />
                      <Tooltip
                        contentStyle={{
                          background: '#1a1a2e',
                          border: '1px solid #4fc3f7',
                          borderRadius: '8px',
                          color: '#fff',
                        }}
                        formatter={(value) => [
                          `$${value.toFixed(2)}`,
                          'Balance',
                        ]}
                        labelStyle={{ color: '#8f9bb3' }}
                      />
                      <ReferenceLine
                        y={selectedAccount.capital}
                        stroke="#8f9bb3"
                        strokeDasharray="5 5"
                        label={{
                          value: 'Start',
                          position: 'insideTopRight',
                          fill: '#8f9bb3',
                          fontSize: 10,
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey="balance"
                        stroke="#4fc3f7"
                        strokeWidth={2.5}
                        dot={{ fill: '#4fc3f7', r: 3, strokeWidth: 0 }}
                        activeDot={{
                          r: 6,
                          fill: '#4fc3f7',
                          stroke: '#fff',
                          strokeWidth: 2,
                        }}
                        fill="url(#balanceGradient)"
                      />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          )}

          {/* TAB: TABLE */}
          {activeTab === 'table' && (
            <div className="cc-section cc-table-section">
              <div className="cc-table-header">
                <h3>Trade Progression</h3>
                <div className="cc-table-actions">
                  <label className="cc-inline-checkbox">
                    <input
                      type="checkbox"
                      checked={includeAllTrades}
                      onChange={(e) => setIncludeAllTrades(e.target.checked)}
                    />
                    <span>Include historical trades</span>
                  </label>
                  <button
                    className="cc-pdf-btn"
                    onClick={() => downloadPDFForAccount(selectedAccount)}
                  >
                    📄 Download PDF
                  </button>
                </div>
              </div>

              <div className="cc-trades-table-container">
                <table className="cc-trades-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Date</th>
                      <th>Event</th>
                      <th>Balance</th>
                      <th>Peak</th>
                      <th>Ref Level</th>
                      <th>Peak $ Risk</th>
                      <th>Current $ Risk</th>
                      <th>Rule</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tradesToShow.length === 0 ? (
                      <tr>
                        <td colSpan="9" className="cc-empty-cell">
                          <div className="cc-empty-state">
                            <div className="cc-empty-icon">📭</div>
                            <p>No trades yet</p>
                            <p className="cc-empty-hint">
                              Record trades in your journal to see progression.
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      tradesToShow.map((t) => (
                        <tr key={t.index}>
                          <td>{t.index}</td>
                          <td>{formatDate(t.date)}</td>
                          <td
                            className={
                              t.outcome === 'win'
                                ? 'cc-win-cell'
                                : 'cc-loss-cell'
                            }
                          >
                            {t.event}
                          </td>
                          <td>${t.balance.toFixed(2)}</td>
                          <td>${t.peak.toFixed(2)}</td>
                          <td>${t.refLevel.toFixed(2)}</td>
                          <td>${t.peakRisk.toFixed(2)}</td>
                          <td>${t.currentRisk.toFixed(2)}</td>
                          <td
                            className={
                              t.rule.includes('STOP') ? 'cc-stop-cell' : ''
                            }
                          >
                            {t.rule}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {progression && progression.trades.length > 20 && (
                <button
                  className="cc-view-all-btn"
                  onClick={() => setShowAllTrades(!showAllTrades)}
                >
                  {showAllTrades
                    ? 'Show Less'
                    : `View All (${progression.trades.length} trades)`}
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* ============ MODALS ============ */}

      {/* Rules */}
      {showRulesModal && (
        <div
          className="cc-modal-overlay"
          onClick={() => setShowRulesModal(false)}
        >
          <div
            className="cc-modal-content cc-rules-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>System Rules — Peak-Locked Risk with Half-Reset</h3>
            <div className="cc-rules-content">
              <h4>On the Way Up</h4>
              <ul>
                <li>
                  New all-time high → risk ={' '}
                  {selectedAccount?.defaultRiskPercent || DEFAULT_RISK}% × new
                  balance
                </li>
                <li>
                  +25% above Reference Level → risk ={' '}
                  {selectedAccount?.defaultRiskPercent || DEFAULT_RISK}% × new
                  balance (new Reference)
                </li>
              </ul>
              <h4>On the Way Down (up to −50% from Reference)</h4>
              <ul>
                <li>
                  HOLD dollar risk constant (risk % rises as balance falls —
                  this is intended)
                </li>
              </ul>
              <h4>At −50% from Reference</h4>
              <ul>
                <li>Reset: Reference = balance, Peak = balance</li>
                <li>
                  Risk = {selectedAccount?.defaultRiskPercent || DEFAULT_RISK}%
                  × balance
                </li>
              </ul>
              <h4>At −75% from All-Time Peak</h4>
              <ul>
                <li>HARD STOP. Review. Restart at 1.5%.</li>
              </ul>
            </div>
            <button
              className="cc-close-btn"
              onClick={() => setShowRulesModal(false)}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Edit Name */}
      {showEditNameModal && (
        <div
          className="cc-modal-overlay"
          onClick={() => setShowEditNameModal(false)}
        >
          <div
            className="cc-modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Rename Account</h3>
            <p className="cc-modal-note">
              Change the display name. This does not affect any calculation.
            </p>
            <div className="cc-form-group">
              <label>Account Name</label>
              <input
                type="text"
                value={editNameValue}
                onChange={(e) => setEditNameValue(e.target.value)}
                autoFocus
                onKeyDown={(e) => e.key === 'Enter' && handleRenameSubmit()}
              />
            </div>
            <div className="cc-modal-actions">
              <button className="cc-save-btn" onClick={handleRenameSubmit}>
                Save Name
              </button>
              <button
                className="cc-cancel-btn"
                onClick={() => setShowEditNameModal(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Capital */}
      {showEditCapitalModal && (
        <div
          className="cc-modal-overlay"
          onClick={() => setShowEditCapitalModal(false)}
        >
          <div
            className="cc-modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Edit Capital</h3>
            <p className="cc-modal-note">
              Trade history is preserved. The trade date range stays the same —
              only the starting capital changes.
            </p>
            <div className="cc-form-group">
              <label>New Capital ($)</label>
              <input
                type="number"
                value={editCapitalValue}
                onChange={(e) => setEditCapitalValue(e.target.value)}
                autoFocus
              />
            </div>
            <div className="cc-modal-actions">
              <button
                className="cc-save-btn"
                onClick={handleEditCapitalSubmit}
              >
                Save
              </button>
              <button
                className="cc-cancel-btn"
                onClick={() => setShowEditCapitalModal(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Default Risk */}
      {showEditRiskModal && (
        <div
          className="cc-modal-overlay"
          onClick={() => setShowEditRiskModal(false)}
        >
          <div
            className="cc-modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Edit Default Risk %</h3>
            <p className="cc-modal-note">
              The default risk percentage is the base rate used for compounding.
              Changing this will recalculate all trade progression.
            </p>
            <div className="cc-form-group">
              <label>Default Risk %</label>
              <input
                type="number"
                value={editRiskValue}
                onChange={(e) => setEditRiskValue(e.target.value)}
                step="0.5"
                min="0.1"
                max="100"
                autoFocus
              />
            </div>
            <div className="cc-modal-actions">
              <button className="cc-save-btn" onClick={handleEditRiskSubmit}>
                Save & Recalculate
              </button>
              <button
                className="cc-cancel-btn"
                onClick={() => setShowEditRiskModal(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Confirm */}
      {showClearConfirm && (
        <div
          className="cc-modal-overlay"
          onClick={() => setShowClearConfirm(false)}
        >
          <div
            className="cc-modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Clear / Reset "{selectedAccount?.name}"?</h3>
            <p className="cc-modal-note">
              This will set the account's capital to $0 and remove its current
              progression. The account remains in your list — you can set a new
              capital anytime. Your journal trades are NOT affected.
            </p>
            <div className="cc-modal-actions">
              <button
                className="cc-save-btn cc-danger"
                onClick={handleClearConfirm}
              >
                Yes, Clear
              </button>
              <button
                className="cc-cancel-btn"
                onClick={() => setShowClearConfirm(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirm */}
      {showDeleteConfirm && (
        <div
          className="cc-modal-overlay"
          onClick={() => setShowDeleteConfirm(false)}
        >
          <div
            className="cc-modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Delete "{deletingAccount?.name}"?</h3>
            <p className="cc-modal-note">
              This will permanently remove this account from your list. Your
              journal trades and other accounts are NOT affected. This cannot
              be undone.
            </p>
            <div className="cc-modal-actions">
              <button
                className="cc-save-btn cc-danger"
                onClick={handleDeleteConfirm}
              >
                Yes, Delete Account
              </button>
              <button
                className="cc-cancel-btn"
                onClick={() => setShowDeleteConfirm(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CompoundCalculator;