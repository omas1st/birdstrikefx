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

const STORAGE_KEY = 'compound_calculator_v2';
const DEFAULT_RISK = 3;

const DEFAULT_STATE = {
  capital: null,
  capitalSetAt: null,
  defaultRiskPercent: DEFAULT_RISK,
  lastDownloadAt: null,
};

const TIME_RANGES = [
  { label: '7 Days', value: '7days' },
  { label: '30 Days', value: '30days' },
  { label: '3 Months', value: '3months' },
  { label: '6 Months', value: '6months' },
  { label: '1 Year', value: '1year' },
  { label: 'All Time', value: 'all' },
  { label: 'Custom', value: 'custom' },
];

const CompoundCalculator = () => {
  const [state, setState] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return { ...DEFAULT_STATE, ...JSON.parse(saved) };
      return DEFAULT_STATE;
    } catch {
      return DEFAULT_STATE;
    }
  });

  const [dbTrades, setDbTrades] = useState([]);
  const [loadingTrades, setLoadingTrades] = useState(false);
  const [capitalInput, setCapitalInput] = useState('');
  const [showAllTrades, setShowAllTrades] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showEditCapitalModal, setShowEditCapitalModal] = useState(false);
  const [showEditRiskModal, setShowEditRiskModal] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [editCapitalValue, setEditCapitalValue] = useState('');
  const [editRiskValue, setEditRiskValue] = useState('');
  const [chartTimeRange, setChartTimeRange] = useState('1year');
  const [chartCustomStart, setChartCustomStart] = useState('');
  const [chartCustomEnd, setChartCustomEnd] = useState('');
  const [includeAllTrades, setIncludeAllTrades] = useState(false);
  const [activeTab, setActiveTab] = useState('chart');

  const hasCapital = state.capital !== null && state.capital > 0;

  // Persist
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Save failed', e);
    }
  }, [state]);

  // Fetch DB trades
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
    if (!hasCapital) return;
    fetchTrades();
    const onFocus = () => fetchTrades();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [hasCapital, fetchTrades]);

  // ---- Compute progression from DB trades ----
  const progression = useMemo(() => {
    if (!hasCapital) return null;

    const riskRate = state.defaultRiskPercent / 100;
    const capitalSetDate = new Date(state.capitalSetAt);
    const capitalSetDay = new Date(capitalSetDate);
    capitalSetDay.setHours(0, 0, 0, 0);

    // Filter trades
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

    // Starting point
    const startDate =
      includeAllTrades && sorted.length > 0
        ? new Date(sorted[0].date)
        : capitalSetDate;

    let balance = state.capital;
    let peak = state.capital;
    let refLevel = state.capital;
    let peakRisk = state.capital * riskRate;
    let currentRisk = peakRisk;
    let allTimePeak = state.capital;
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
  }, [dbTrades, state, includeAllTrades, hasCapital]);

  // ---- Chart data ----
  const chartData = useMemo(() => {
    if (!progression) return [];
    const points = [
      { date: progression.startDate, balance: state.capital, isStart: true },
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
      case 'all':
      default:
        break;
    }

    let filtered = points;
    if (startDate) filtered = filtered.filter((p) => p.date >= startDate);
    if (endDate) {
      endDate.setHours(23, 59, 59, 999);
      filtered = filtered.filter((p) => p.date <= endDate);
    }

    const shortFormat = chartTimeRange === '7days' || chartTimeRange === '30days' || chartTimeRange === 'custom';
    return filtered.map((p) => ({
      date: p.date.getTime(),
      label: p.date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: shortFormat ? undefined : '2-digit',
      }),
      balance: parseFloat(p.balance.toFixed(2)),
    }));
  }, [progression, chartTimeRange, chartCustomStart, chartCustomEnd, state.capital]);

  // ---- Helpers ----
  const needsDownload = useCallback(() => {
    if (!progression || progression.trades.length === 0) return false;
    if (!state.lastDownloadAt) return true;
    const last = progression.trades[progression.trades.length - 1];
    return new Date(last.date) > new Date(state.lastDownloadAt);
  }, [progression, state.lastDownloadAt]);

  const formatDate = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  // ---- Set Capital ----
  const handleSetCapital = () => {
    const capital = parseFloat(capitalInput);
    if (!capital || capital <= 0 || isNaN(capital)) {
      alert('Please enter a valid capital amount (greater than 0)');
      return;
    }
    setState({
      ...DEFAULT_STATE,
      capital,
      capitalSetAt: new Date().toISOString(),
      defaultRiskPercent: DEFAULT_RISK,
    });
    setCapitalInput('');
  };

  // ---- Download PDF ----
  const downloadPDF = () => {
    if (!progression || progression.trades.length === 0) {
      alert('No trades to download yet');
      return;
    }
    const pdf = new jsPDF('l', 'mm', 'a4');
    pdf.setFontSize(16);
    pdf.text('Compound Calculator Report', 14, 18);
    pdf.setFontSize(10);
    pdf.text(`Starting Capital: $${state.capital.toFixed(2)}`, 14, 26);
    pdf.text(`Default Risk %: ${state.defaultRiskPercent}%`, 14, 32);
    pdf.text(`Total Trades: ${progression.trades.length}`, 14, 38);
    pdf.text(`Final Balance: $${progression.balance.toFixed(2)}`, 14, 44);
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

    progression.trades.forEach((t) => {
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

    pdf.save(`compound-calculator-${new Date().toISOString().slice(0, 10)}.pdf`);
    setState((prev) => ({ ...prev, lastDownloadAt: new Date().toISOString() }));
  };

  // ---- Edit Capital ----
  const handleEditCapitalClick = () => {
    if (needsDownload()) {
      if (
        window.confirm(
          'You have new trade data that has not been downloaded. Download the PDF first?'
        )
      ) {
        downloadPDF();
      }
      return;
    }
    setEditCapitalValue(String(state.capital));
    setShowEditCapitalModal(true);
  };

  const handleEditCapitalSubmit = () => {
    const newCapital = parseFloat(editCapitalValue);
    if (!newCapital || newCapital <= 0 || isNaN(newCapital)) {
      alert('Please enter a valid capital amount');
      return;
    }
    setState({
      ...state,
      capital: newCapital,
      capitalSetAt: new Date().toISOString(),
    });
    setShowEditCapitalModal(false);
    setEditCapitalValue('');
  };

  // ---- Edit Default Risk ----
  const handleEditRiskClick = () => {
    setEditRiskValue(String(state.defaultRiskPercent));
    setShowEditRiskModal(true);
  };

  const handleEditRiskSubmit = () => {
    const newRisk = parseFloat(editRiskValue);
    if (!newRisk || newRisk <= 0 || newRisk > 100 || isNaN(newRisk)) {
      alert('Please enter a valid risk percent (1–100)');
      return;
    }
    const confirmed = window.confirm(
      `Change default risk from ${state.defaultRiskPercent}% to ${newRisk}%?\n\n⚠️ This will recalculate all trade progression using the new risk percentage. Continue?`
    );
    if (!confirmed) return;
    setState({ ...state, defaultRiskPercent: newRisk });
    setShowEditRiskModal(false);
    setEditRiskValue('');
  };

  // ---- Clear ----
  const handleClearClick = () => {
    if (needsDownload()) {
      if (
        window.confirm(
          'You have new trade data that has not been downloaded. Download the PDF first?'
        )
      ) {
        downloadPDF();
      }
      return;
    }
    setShowClearConfirm(true);
  };

  const handleClearConfirm = () => {
    setState({ ...DEFAULT_STATE, capital: 0 });
    setShowClearConfirm(false);
    setDbTrades([]);
  };

  // ---- Table view ----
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

  return (
    <div className="compound-calculator">
      {/* Header */}
      <div className="cc-header">
        <div>
          <h2>Compound Calculator</h2>
          <p className="cc-subtitle">
            Peak-Locked Risk with Half-Reset — auto-calculated from your recorded
            trades
          </p>
        </div>
        {hasCapital && (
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

      {/* SET CAPITAL SCREEN */}
      {!hasCapital ? (
        <div className="set-capital-section">
          <div className="set-capital-icon">💰</div>
          <h3>Set Your Starting Capital</h3>
          <p className="set-capital-note">
            Enter your capital to begin tracking with the Peak-Locked Risk
            system. Trades will be automatically pulled from your journal.
          </p>
          <div className="set-capital-form">
            <input
              type="number"
              value={capitalInput}
              onChange={(e) => setCapitalInput(e.target.value)}
              placeholder="Enter capital amount (e.g., 100)"
              className="capital-input"
              onKeyDown={(e) => e.key === 'Enter' && handleSetCapital()}
            />
            <button className="set-capital-btn" onClick={handleSetCapital}>
              Set Capital
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* SECTION 1: CAPITAL & RISK OVERVIEW */}
          <div className="cc-section">
            <div className="cc-stat-grid">
              <div className="cc-stat-card">
                <div className="cc-stat-label">Current Capital</div>
                <div className="cc-stat-value">
                  ${state.capital?.toFixed(2)}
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
                <div className="cc-stat-value">{state.defaultRiskPercent}%</div>
              </div>
              <div className="cc-stat-card">
                <div className="cc-stat-label">Current Risk %</div>
                <div
                  className={`cc-stat-value ${
                    stats.currentRiskPct > state.defaultRiskPercent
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
                          <stop offset="0%" stopColor="#4fc3f7" stopOpacity={0.3} />
                          <stop offset="100%" stopColor="#4fc3f7" stopOpacity={0} />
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
                        formatter={(value) => [`$${value.toFixed(2)}`, 'Balance']}
                        labelStyle={{ color: '#8f9bb3' }}
                      />
                      <ReferenceLine
                        y={state.capital}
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
                        activeDot={{ r: 6, fill: '#4fc3f7', stroke: '#fff', strokeWidth: 2 }}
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
                  <button className="cc-pdf-btn" onClick={downloadPDF}>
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
                              t.outcome === 'win' ? 'cc-win-cell' : 'cc-loss-cell'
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

      {/* ==== MODALS ==== */}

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
                  New all-time high → risk = {state.defaultRiskPercent}% × new
                  balance
                </li>
                <li>
                  +25% above Reference Level → risk = {state.defaultRiskPercent}
                  % × new balance (new Reference)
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
                <li>Risk = {state.defaultRiskPercent}% × balance</li>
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
              Trade history is preserved. The new capital resets the starting
              point and current risk recalculation.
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
              <button className="cc-save-btn" onClick={handleEditCapitalSubmit}>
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
            <h3>Clear All Data?</h3>
            <p className="cc-modal-note">
              This will set capital to $0 and remove the calculator state. This
              cannot be undone. Your trades in the journal are NOT affected.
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
    </div>
  );
};

export default CompoundCalculator;