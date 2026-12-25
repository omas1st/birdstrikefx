import React, { useState, useEffect, useMemo } from 'react';
import { getTrades } from '../services/api';
import './PerformanceCalendar.css';

const ratioOptions = [
  { label: '1:1', value: 1 },
  { label: '1.5:1', value: 1.5 },
  { label: '2:1', value: 2 },
  { label: '2.5:1', value: 2.5 },
  { label: '3:1', value: 3 },
  { label: '3.5:1', value: 3.5 },
  { label: '4:1', value: 4 },
  { label: '5:1', value: 5 },
];

const monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

// ===== Strategy short-name configuration =====
// The short names used in 2-strategy combinations.
const KNOWN_SHORT_NAMES = ['BRC', 'HSS', 'LSR', 'TRC'];

// Map full strategy names -> short names.
// If your strategies are stored with full names, add them here.
// Example:
//   'Break and Retest Confirmation': 'BRC',
//   'Higher Swing Structure': 'HSS',
//   'Liquidity Sweep Reversal': 'LSR',
//   'Trend Reversal Continuation': 'TRC',
const STRATEGY_SHORT_NAMES = {
  // Add your full-name mappings here if needed.
};

const getShortStrategyName = (name) => {
  if (!name) return '';
  const trimmed = String(name).trim();
  const upper = trimmed.toUpperCase();

  // 1. Explicit mapping (full name or uppercase key)
  if (STRATEGY_SHORT_NAMES[trimmed]) return STRATEGY_SHORT_NAMES[trimmed];
  if (STRATEGY_SHORT_NAMES[upper]) return STRATEGY_SHORT_NAMES[upper];

  // 2. Already a known short name
  if (KNOWN_SHORT_NAMES.includes(upper)) return upper;

  // 3. Token match inside the name (e.g. "BRC Setup" -> "BRC")
  for (const short of KNOWN_SHORT_NAMES) {
    const re = new RegExp(`(^|[^A-Z])${short}([^A-Z]|$)`);
    if (re.test(upper)) return short;
  }

  // 4. Fallback: initials of each word, or first 4 letters for single word
  const words = trimmed.split(/\s+/);
  if (words.length === 1) {
    return trimmed.length > 4 ? trimmed.slice(0, 4).toUpperCase() : trimmed.toUpperCase();
  }
  return words.map(w => (w[0] || '').toUpperCase()).join('');
};

// Helpers for Monthly Summary
const normalizeOutcome = (trade) => {
  const raw = String(trade.outcome || trade.result || '').toLowerCase().trim();
  if (raw === 'win' || raw === 'won' || raw === 'w') return 'win';
  if (raw === 'loss' || raw === 'lose' || raw === 'lost' || raw === 'l') return 'loss';
  if (raw === 'be' || raw === 'breakeven' || raw === 'break-even' || raw === 'break even') return 'be';
  if (raw === 'unresolved' || raw === 'open' || raw === 'pending' || raw === 'unres') return 'unresolved';
  return 'loss';
};

const isUnresolvedTrade = (trade, normalizedOutcome) => {
  if (normalizedOutcome === 'unresolved') return true;
  if (trade.unresolved === true || trade.resolved === false) return true;
  return false;
};

const getTradeR = (trade, defaultRiskReward, normalizedOutcome) => {
  const direct =
    trade.postedR ?? trade.posted_r ?? trade.rMultiple ?? trade.pnlR ?? trade.pnl_r;
  if (direct !== undefined && direct !== null && direct !== '') {
    return Number(direct);
  }
  if (normalizedOutcome === 'win') return defaultRiskReward;
  if (normalizedOutcome === 'be' || normalizedOutcome === 'unresolved') return 0;
  return -1;
};

const formatR = (val) => {
  const num = Number(val) || 0;
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(2)}R`;
};

const PerformanceCalendar = () => {
  const [allTrades, setAllTrades] = useState([]);
  const [loading, setLoading] = useState(false);
  const [currentYear, setCurrentYear] = useState(new Date().getFullYear());
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth());
  const [riskReward, setRiskReward] = useState(2);
  const [showMonthPicker, setShowMonthPicker] = useState(false);

  // Filters
  const [selectedPair, setSelectedPair] = useState('All');
  const [selectedStrategy, setSelectedStrategy] = useState('All');
  const [selectedSetup, setSelectedSetup] = useState('All');

  // Day detail modal state
  const [selectedDay, setSelectedDay] = useState(null); // { day, info }
  const [showDayModal, setShowDayModal] = useState(false);

  // Monthly summary modal state
  const [showMonthlySummary, setShowMonthlySummary] = useState(false);
  const [summaryYear, setSummaryYear] = useState(new Date().getFullYear());

  useEffect(() => {
    const fetchAllTrades = async () => {
      setLoading(true);
      try {
        const res = await getTrades({ limit: 0, sortBy: 'date', sortOrder: 'asc' });
        setAllTrades(res.data.trades);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    fetchAllTrades();
  }, []);

  // Unique filter options
  const uniquePairs = useMemo(
    () => ['All', ...new Set(allTrades.map(t => t.pair).filter(Boolean))].sort(),
    [allTrades]
  );

  const uniqueStrategies = useMemo(
    () => ['All', ...new Set(allTrades.map(t => t.strategy).filter(Boolean))].sort(),
    [allTrades]
  );

  // Build 2-strategy combination options (short labels like "BRC + HSS")
  const strategyFilterOptions = useMemo(() => {
    const singles = uniqueStrategies.filter(s => s !== 'All');
    const combos = [];
    for (let i = 0; i < singles.length; i++) {
      for (let j = i + 1; j < singles.length; j++) {
        const a = singles[i];
        const b = singles[j];
        const shortA = getShortStrategyName(a);
        const shortB = getShortStrategyName(b);
        combos.push({
          value: `combo::${a}||${b}`,
          label: `${shortA} + ${shortB}`,
        });
      }
    }
    combos.sort((x, y) => x.label.localeCompare(y.label));
    return { singles, combos };
  }, [uniqueStrategies]);

  const uniqueSetups = useMemo(() => {
    const setups = allTrades.map(t => `${t.pair}||${t.strategy}`);
    return ['All', ...new Set(setups)].sort();
  }, [allTrades]);

  // Filter trades for selected month and filters
  const filteredTrades = useMemo(() => {
    return allTrades.filter(trade => {
      const d = new Date(trade.date);
      const inMonth = d.getFullYear() === currentYear && d.getMonth() === currentMonth;

      const matchPair = selectedPair === 'All' || trade.pair === selectedPair;

      let matchStrategy = true;
      if (selectedStrategy !== 'All') {
        if (selectedStrategy.startsWith('combo::')) {
          const comboStr = selectedStrategy.slice('combo::'.length);
          const comboStrategies = comboStr.split('||');
          matchStrategy = comboStrategies.includes(trade.strategy);
        } else {
          matchStrategy = trade.strategy === selectedStrategy;
        }
      }

      const matchSetup =
        selectedSetup === 'All' || `${trade.pair}||${trade.strategy}` === selectedSetup;

      return inMonth && matchPair && matchStrategy && matchSetup;
    });
  }, [
    allTrades,
    currentYear,
    currentMonth,
    selectedPair,
    selectedStrategy,
    selectedSetup,
  ]);

  // Build calendar days with P&L + trade counts
  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const firstDayOfMonth = new Date(currentYear, currentMonth, 1).getDay(); // 0=Sunday

  const dailyData = useMemo(() => {
    const map = new Map();
    filteredTrades.forEach(trade => {
      const day = new Date(trade.date).getDate();
      if (!map.has(day)) map.set(day, { pnl: 0, count: 0, wins: 0, losses: 0, trades: [] });
      const entry = map.get(day);
      const amount = trade.outcome === 'win' ? riskReward : -1;
      entry.pnl += amount;
      entry.count += 1;
      if (trade.outcome === 'win') {
        entry.wins += 1;
      } else {
        entry.losses += 1;
      }
      entry.trades.push(trade);
    });
    return map;
  }, [filteredTrades, riskReward]);

  // Build weeks array
  const weeks = useMemo(() => {
    const weeksArr = [];
    let dayCounter = 1;
    const totalCells = Math.ceil((firstDayOfMonth + daysInMonth) / 7) * 7;
    for (let i = 0; i < totalCells; i += 7) {
      const week = [];
      for (let j = 0; j < 7; j++) {
        const cellIndex = i + j;
        if (cellIndex < firstDayOfMonth || dayCounter > daysInMonth) {
          week.push(null);
        } else {
          const day = dayCounter;
          const info = dailyData.get(day);
          week.push({ day, info: info || null });
          dayCounter++;
        }
      }
      weeksArr.push(week);
    }
    return weeksArr;
  }, [firstDayOfMonth, daysInMonth, dailyData]);

  // Weekly totals (P&L)
  const weeklyTotals = useMemo(() => {
    return weeks.map(week => {
      let total = 0;
      week.forEach(cell => {
        if (cell && cell.info) total += cell.info.pnl;
      });
      return total;
    });
  }, [weeks]);

  // Weekly summaries (trades / wins / losses)
  const weeklySummaries = useMemo(() => {
    return weeks.map(week => {
      let trades = 0;
      let wins = 0;
      let losses = 0;
      week.forEach(cell => {
        if (cell && cell.info) {
          trades += cell.info.count;
          wins += cell.info.wins;
          losses += cell.info.losses;
        }
      });
      return { trades, wins, losses };
    });
  }, [weeks]);

  // Monthly total
  const monthlyTotal = useMemo(
    () => weeklyTotals.reduce((sum, t) => sum + t, 0),
    [weeklyTotals]
  );

  // Monthly trade summary (total / wins / losses / percentages)
  const monthlySummary = useMemo(() => {
    const totalTrades = filteredTrades.length;
    const wins = filteredTrades.filter(t => t.outcome === 'win').length;
    const losses = totalTrades - wins;
    const winPct = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
    const lossPct = totalTrades > 0 ? (losses / totalTrades) * 100 : 0;
    return { totalTrades, wins, losses, winPct, lossPct };
  }, [filteredTrades]);

  // Navigation
  const goToPrevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear(prev => prev - 1);
    } else {
      setCurrentMonth(prev => prev - 1);
    }
  };

  const goToNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear(prev => prev + 1);
    } else {
      setCurrentMonth(prev => prev + 1);
    }
  };

  const handleClearFilters = () => {
    setSelectedPair('All');
    setSelectedStrategy('All');
    setSelectedSetup('All');
  };

  const handleMonthYearChange = (month, year) => {
    setCurrentMonth(month);
    setCurrentYear(year);
    setShowMonthPicker(false);
  };

  const monthName = monthNames[currentMonth];
  const yearList = useMemo(() => {
    const currentY = new Date().getFullYear();
    const years = [];
    for (let y = currentY - 5; y <= currentY + 5; y++) years.push(y);
    return years;
  }, []);

  // Handle day click
  const handleDayClick = (day, info) => {
    setSelectedDay({
      day,
      info: info || { pnl: 0, count: 0, wins: 0, losses: 0, trades: [] },
    });
    setShowDayModal(true);
  };

  const closeDayModal = () => {
    setShowDayModal(false);
    setSelectedDay(null);
  };

  // Cumulative P&L up to selected day (all trades)
  const cumulativeUpToSelectedDay = useMemo(() => {
    if (!selectedDay) return 0;
    let sum = 0;
    filteredTrades.forEach(trade => {
      const d = new Date(trade.date);
      if (d.getDate() <= selectedDay.day) {
        sum += trade.outcome === 'win' ? riskReward : -1;
      }
    });
    return sum;
  }, [filteredTrades, selectedDay, riskReward]);

  // Cumulative P&L up to selected day (entered trades only)
  const cumulativeEnteredUpToSelectedDay = useMemo(() => {
    if (!selectedDay) return 0;
    let sum = 0;
    filteredTrades.forEach(trade => {
      const d = new Date(trade.date);
      if (d.getDate() <= selectedDay.day && trade.entered) {
        sum += trade.outcome === 'win' ? riskReward : -1;
      }
    });
    return sum;
  }, [filteredTrades, selectedDay, riskReward]);

  // Encouragement comment
  const getEncouragement = (cumulative) => {
    if (cumulative > 0)
      return 'Great job! Keep up the discipline and let your winners run.';
    if (cumulative < 0)
      return 'Stay focused. Review your losing trades and stick to your plan.';
    return 'A balanced day. Stay consistent and keep learning.';
  };

  // Open Monthly Summary modal
  const openMonthlySummary = () => {
    setSummaryYear(currentYear);
    setShowMonthlySummary(true);
  };

  const closeMonthlySummary = () => {
    setShowMonthlySummary(false);
  };

  // Build year-wide monthly summary data
  const yearlyMonthlySummary = useMemo(() => {
    const monthBuckets = Array.from({ length: 12 }, (_, idx) => ({
      monthIndex: idx,
      monthName: monthNames[idx],
      r: 0,
      trades: 0,
      wins: 0,
      losses: 0,
      be: 0,
      unresolved: 0,
    }));

    allTrades.forEach((trade) => {
      const d = new Date(trade.date);
      if (Number.isNaN(d.getTime())) return;
      if (d.getFullYear() !== summaryYear) return;

      const mIdx = d.getMonth();
      const bucket = monthBuckets[mIdx];
      const normalizedOutcome = normalizeOutcome(trade);
      const unresolved = isUnresolvedTrade(trade, normalizedOutcome);

      const rValue = getTradeR(trade, riskReward, normalizedOutcome);

      bucket.r += rValue;
      bucket.trades += 1;

      if (normalizedOutcome === 'win') bucket.wins += 1;
      else if (normalizedOutcome === 'loss') bucket.losses += 1;
      else if (normalizedOutcome === 'be') bucket.be += 1;

      if (unresolved) bucket.unresolved += 1;
    });

    const totals = monthBuckets.reduce(
      (acc, m) => {
        acc.r += m.r;
        acc.trades += m.trades;
        acc.wins += m.wins;
        acc.losses += m.losses;
        acc.be += m.be;
        acc.unresolved += m.unresolved;
        return acc;
      },
      { r: 0, trades: 0, wins: 0, losses: 0, be: 0, unresolved: 0 }
    );

    return { monthBuckets, totals };
  }, [allTrades, summaryYear, riskReward]);

  const selectedDayInfo = selectedDay?.info;

  // Extra stats for Monthly Summary modal
  const summaryExtraStats = useMemo(() => {
    const { monthBuckets, totals } = yearlyMonthlySummary;
    const winRate = totals.trades > 0 ? (totals.wins / totals.trades) * 100 : 0;
    const avgTradesPerMonth = totals.trades / 12;

    const activeMonths = monthBuckets.filter(m => m.trades > 0);
    let bestMonth = null;
    let worstMonth = null;

    activeMonths.forEach((m) => {
      if (!bestMonth || m.r > bestMonth.r) bestMonth = m;
      if (!worstMonth || m.r < worstMonth.r) worstMonth = m;
    });

    return {
      winRate,
      avgTradesPerMonth,
      bestMonth,
      worstMonth,
    };
  }, [yearlyMonthlySummary]);

  // Display label for the currently selected strategy (short for combos)
  const strategyDisplayLabel = useMemo(() => {
    if (selectedStrategy === 'All') return 'All';
    if (selectedStrategy.startsWith('combo::')) {
      const comboStr = selectedStrategy.slice('combo::'.length);
      const [a, b] = comboStr.split('||');
      return `${getShortStrategyName(a)} + ${getShortStrategyName(b)}`;
    }
    return getShortStrategyName(selectedStrategy);
  }, [selectedStrategy]);

  return (
    <div className="performance-calendar-container">
      <div className="calendar-header-row">
        <h2>Performance Calendar</h2>
        <button className="monthly-summary-btn" onClick={openMonthlySummary}>
          Monthly Summary
        </button>
      </div>

      {/* Filters */}
      <div className="calendar-filters">
        <label>Pair:
          <select value={selectedPair} onChange={(e) => setSelectedPair(e.target.value)}>
            {uniquePairs.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>

        <label>Strategy:
          <select
            className="strategy-select"
            value={selectedStrategy}
            title={strategyDisplayLabel}
            onChange={(e) => setSelectedStrategy(e.target.value)}
          >
            <option value="All">All</option>
            {strategyFilterOptions.singles.map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
            {strategyFilterOptions.combos.length > 0 && (
              <optgroup label="2-Strategy Combinations">
                {strategyFilterOptions.combos.map(combo => (
                  <option key={combo.value} value={combo.value}>
                    {combo.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>

        <label>Setup:
          <select value={selectedSetup} onChange={(e) => setSelectedSetup(e.target.value)}>
            {uniqueSetups.map(s => {
              const display = s === 'All' ? 'All' : s.replace('||', ' + ');
              return <option key={s} value={s}>{display}</option>;
            })}
          </select>
        </label>

        <label>Risk-Reward:
          <select value={riskReward} onChange={(e) => setRiskReward(Number(e.target.value))}>
            {ratioOptions.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </label>

        <button className="clear-filters-btn" onClick={handleClearFilters}>Clear All</button>
      </div>

      {/* Month navigation */}
      <div className="calendar-nav">
        <button onClick={goToPrevMonth}>← Prev</button>
        <span className="month-title" onClick={() => setShowMonthPicker(!showMonthPicker)}>
          {monthName} {currentYear}
        </span>
        <button onClick={goToNextMonth}>Next →</button>
      </div>

      {/* Month/Year picker */}
      {showMonthPicker && (
        <div className="month-picker">
          <div className="month-picker-controls">
            <select
              value={currentMonth}
              onChange={(e) => handleMonthYearChange(Number(e.target.value), currentYear)}
            >
              {monthNames.map((m, idx) => (
                <option key={idx} value={idx}>{m}</option>
              ))}
            </select>
            <select
              value={currentYear}
              onChange={(e) => handleMonthYearChange(currentMonth, Number(e.target.value))}
            >
              {yearList.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
            <button className="picker-done-btn" onClick={() => setShowMonthPicker(false)}>
              Done
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p>Loading...</p>
      ) : (
        <>
          <div className="calendar-grid-wrapper">
            <table className="calendar-table">
              <thead>
                <tr>
                  <th>Sun</th>
                  <th>Mon</th>
                  <th>Tue</th>
                  <th>Wed</th>
                  <th>Thu</th>
                  <th>Fri</th>
                  <th>Sat</th>
                  <th className="weekly-total-header">Week Total</th>
                </tr>
              </thead>
              <tbody>
                {weeks.map((week, weekIdx) => (
                  <tr key={weekIdx}>
                    {week.map((cell, dayIdx) => {
                      if (!cell) return <td key={dayIdx} className="empty-cell"></td>;
                      const { day, info } = cell;
                      const pnl = info ? info.pnl : 0;
                      const bgClass =
                        pnl > 0 ? 'bg-positive' : pnl < 0 ? 'bg-negative' : 'bg-neutral';
                      return (
                        <td
                          key={dayIdx}
                          className={`day-cell ${bgClass} clickable`}
                          onClick={() => handleDayClick(day, info)}
                          title="Click for details"
                        >
                          <div className="day-number">{day}</div>
                          <div className="day-pnl">
                            {info ? (pnl > 0 ? '+' : '') + pnl.toFixed(1) : ''}
                          </div>
                          {info && (
                            <div className="day-stats">
                              <span className="day-total">T: {info.count}</span>
                              <span className="day-wins">W: {info.wins}</span>
                              <span className="day-losses">L: {info.losses}</span>
                            </div>
                          )}
                        </td>
                      );
                    })}
                    <td
                      className={`week-total ${
                        weeklyTotals[weekIdx] > 0
                          ? 'bg-positive'
                          : weeklyTotals[weekIdx] < 0
                          ? 'bg-negative'
                          : 'bg-neutral'
                      }`}
                    >
                      <div className="week-total-pnl">
                        {weeklyTotals[weekIdx] > 0 ? '+' : ''}
                        {weeklyTotals[weekIdx].toFixed(2)} R
                      </div>
                      <div className="week-total-stats">
                        <span className="week-total-total">
                          T: {weeklySummaries[weekIdx].trades}
                        </span>
                        <span className="week-total-wins">
                          W: {weeklySummaries[weekIdx].wins}
                        </span>
                        <span className="week-total-losses">
                          L: {weeklySummaries[weekIdx].losses}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan="7" className="monthly-total-label">Monthly Total</td>
                  <td
                    className={`monthly-total-value ${
                      monthlyTotal > 0
                        ? 'bg-positive'
                        : monthlyTotal < 0
                        ? 'bg-negative'
                        : 'bg-neutral'
                    }`}
                  >
                    {monthlyTotal > 0 ? '+' : ''}
                    {monthlyTotal.toFixed(2)} R
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Monthly trade summary */}
          <div className="calendar-summary">
            <div className="summary-card summary-total">
              <span className="summary-label">Total Trades</span>
              <span className="summary-value">{monthlySummary.totalTrades}</span>
            </div>
            <div className="summary-card summary-wins">
              <span className="summary-label">Winning Trades</span>
              <span className="summary-value">{monthlySummary.wins}</span>
            </div>
            <div className="summary-card summary-losses">
              <span className="summary-label">Losing Trades</span>
              <span className="summary-value">{monthlySummary.losses}</span>
            </div>
            <div className="summary-card summary-win-pct">
              <span className="summary-label">Win Rate</span>
              <span className="summary-value">{monthlySummary.winPct.toFixed(1)}%</span>
            </div>
            <div className="summary-card summary-loss-pct">
              <span className="summary-label">Loss Rate</span>
              <span className="summary-value">{monthlySummary.lossPct.toFixed(1)}%</span>
            </div>
          </div>
        </>
      )}

      {/* Day detail modal */}
      {showDayModal && selectedDay && (
        <div className="modal-overlay" onClick={closeDayModal}>
          <div
            className="modal-content day-detail-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>
              Day Details: {selectedDay.day} {monthName} {currentYear}
            </h3>
            <div className="day-summary">
              <p>
                Net P&L for day:{' '}
                <span className={selectedDayInfo.pnl >= 0 ? 'positive-text' : 'negative-text'}>
                  {selectedDayInfo.pnl > 0 ? '+' : ''}
                  {selectedDayInfo.pnl.toFixed(2)} R
                </span>
              </p>
              <p>
                Total trades: <strong>{selectedDayInfo.count}</strong> | Winning:{' '}
                <span className="positive-text">{selectedDayInfo.wins}</span> | Losing:{' '}
                <span className="negative-text">{selectedDayInfo.losses}</span>
              </p>
              <p>
                Cumulative P&L (All) up to this day:{' '}
                <span className={cumulativeUpToSelectedDay >= 0 ? 'positive-text' : 'negative-text'}>
                  {cumulativeUpToSelectedDay > 0 ? '+' : ''}
                  {cumulativeUpToSelectedDay.toFixed(2)} R
                </span>
              </p>
              <p>
                Cumulative P&L (Entered) up to this day:{' '}
                <span
                  className={
                    cumulativeEnteredUpToSelectedDay >= 0 ? 'positive-text' : 'negative-text'
                  }
                >
                  {cumulativeEnteredUpToSelectedDay > 0 ? '+' : ''}
                  {cumulativeEnteredUpToSelectedDay.toFixed(2)} R
                </span>
              </p>
            </div>

            {selectedDayInfo.trades.length > 0 ? (
              <div className="trade-list">
                {selectedDayInfo.trades.map((trade, idx) => (
                  <div key={idx} className="trade-item">
                    <div className="trade-line">
                      <strong>Setup:</strong> {trade.pair} + {trade.strategy}
                    </div>
                    <div className="trade-line">
                      <strong>Pair:</strong> {trade.pair} | <strong>Strategy:</strong>{' '}
                      {trade.strategy}
                    </div>
                    <div className="trade-line">
                      <strong>Outcome:</strong> {trade.outcome} | <strong>Entered:</strong>{' '}
                      {trade.entered ? 'Yes' : 'No'}
                    </div>
                    <div className="trade-line">
                      <strong>Comment:</strong> {trade.reason || 'A+ setup'}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p>No trades recorded for this day.</p>
            )}

            <div className="encouragement">
              {getEncouragement(cumulativeUpToSelectedDay)}
            </div>

            <button className="close-modal-btn" onClick={closeDayModal}>
              Close
            </button>
          </div>
        </div>
      )}

      {/* Monthly Summary modal */}
      {showMonthlySummary && (
        <div className="modal-overlay" onClick={closeMonthlySummary}>
          <div
            className="modal-content monthly-summary-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="monthly-summary-header">
              <h3>Monthly summary</h3>
              <div className="summary-year-controls">
                <button
                  className="year-nav-btn"
                  onClick={() => setSummaryYear(y => y - 1)}
                  title="Previous Year"
                >
                  ←
                </button>
                <select
                  className="summary-year-select"
                  value={summaryYear}
                  onChange={(e) => setSummaryYear(Number(e.target.value))}
                >
                  {yearList.map(y => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
                <button
                  className="year-nav-btn"
                  onClick={() => setSummaryYear(y => y + 1)}
                  title="Next Year"
                >
                  →
                </button>
              </div>
            </div>

            <div className="summary-table-wrapper">
              <table className="monthly-summary-table">
                <thead>
                  <tr>
                    <th className="col-month">Month</th>
                    <th className="col-r">R</th>
                    <th className="col-trades">Trades</th>
                    <th className="col-wlbe">W/L/BE</th>
                  </tr>
                </thead>
                <tbody>
                  {yearlyMonthlySummary.monthBuckets.map((m) => (
                    <tr key={m.monthIndex}>
                      <td className="col-month">{m.monthName}</td>
                      <td
                        className={`col-r ${
                          m.r > 0 ? 'r-positive' : m.r < 0 ? 'r-negative' : 'r-neutral'
                        }`}
                      >
                        {formatR(m.r)}
                      </td>
                      <td className="col-trades">{m.trades}</td>
                      <td className="col-wlbe">
                        {m.wins}W / {m.losses}L / {m.be}BE
                        {m.unresolved > 0 ? ` (${m.unresolved} unres.)` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="summary-ytd-row">
                    <td className="col-month">YTD {summaryYear}</td>
                    <td
                      className={`col-r ${
                        yearlyMonthlySummary.totals.r > 0
                          ? 'r-positive'
                          : yearlyMonthlySummary.totals.r < 0
                          ? 'r-negative'
                          : 'r-neutral'
                      }`}
                    >
                      {formatR(yearlyMonthlySummary.totals.r)}
                    </td>
                    <td className="col-trades">{yearlyMonthlySummary.totals.trades}</td>
                    <td className="col-wlbe">
                      {yearlyMonthlySummary.totals.wins}W /{' '}
                      {yearlyMonthlySummary.totals.losses}L /{' '}
                      {yearlyMonthlySummary.totals.be}BE
                      {yearlyMonthlySummary.totals.unresolved > 0
                        ? ` (${yearlyMonthlySummary.totals.unresolved} unres.)`
                        : ''}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Helpful extra information */}
            <div className="monthly-summary-extra">
              <div className="extra-stat">
                <span className="extra-stat-label">Win Rate</span>
                <span className="extra-stat-value">
                  {summaryExtraStats.winRate.toFixed(1)}%
                </span>
              </div>
              <div className="extra-stat">
                <span className="extra-stat-label">Avg Trades / Month</span>
                <span className="extra-stat-value">
                  {summaryExtraStats.avgTradesPerMonth.toFixed(1)}
                </span>
              </div>
              <div className="extra-stat">
                <span className="extra-stat-label">Best Month</span>
                <span className="extra-stat-value">
                  {summaryExtraStats.bestMonth
                    ? `${summaryExtraStats.bestMonth.monthName} (${formatR(
                        summaryExtraStats.bestMonth.r
                      )})`
                    : '—'}
                </span>
              </div>
              <div className="extra-stat">
                <span className="extra-stat-label">Worst Month</span>
                <span className="extra-stat-value">
                  {summaryExtraStats.worstMonth
                    ? `${summaryExtraStats.worstMonth.monthName} (${formatR(
                        summaryExtraStats.worstMonth.r
                      )})`
                    : '—'}
                </span>
              </div>
            </div>

            <div className="monthly-summary-footer">
              <p className="summary-note">
                Showing all trades for {summaryYear}. R uses trade R values where available;
                otherwise falls back to the selected Risk-Reward (
                {ratioOptions.find(o => o.value === riskReward)?.label || riskReward}).
              </p>
              <button className="close-modal-btn" onClick={closeMonthlySummary}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PerformanceCalendar;