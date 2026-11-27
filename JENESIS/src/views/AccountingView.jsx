import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { useShortcutAction } from '../context/ShortcutsContext';
import { useI18n } from '../i18n';
import { apiRequest } from '../services/api';
import {
  BookOpen,
  Plus,
  Search,
  CheckCircle,
  AlertCircle,
  RotateCcw,
  Trash2,
  Calendar,
  X,
  ChevronRight,
  Filter
} from 'lucide-react';

import { useRecordMenu } from '../contextmenu/useRecordMenu';
import { formatForeignMoney } from '../money';

export default function AccountingView() {
  const { currentCompany, formatCurrency, formatDate, showToast, refreshKey } = useApp();
  const { t } = useI18n();
  // Right-click on an account or a journal entry: copy it, copy a value.
  const recordMenu = useRecordMenu();

  const [activeTab, setActiveTab] = useState('accounts'); // 'accounts', 'journal', 'ledger'

  // Ctrl+Shift+L — the shell asks for the general ledger tab.
  useEffect(() => {
    const onOpenTab = (event) => {
      if (event.detail === 'ledger') setActiveTab('ledger');
    };
    window.addEventListener('jenesis:open-tab', onOpenTab);
    return () => window.removeEventListener('jenesis:open-tab', onOpenTab);
  }, []);
  const [accounts, setAccounts] = useState([]);
  const [journalEntries, setJournalEntries] = useState([]);
  const [selectedEntry, setSelectedEntry] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Modals
  const [showNewEntryModal, setShowNewEntryModal] = useState(false);
  // Ctrl+N — new journal entry (server enforces journal:post).
  useShortcutAction('Ctrl+N', () => {
    setShowNewEntryModal(true);
    return true;
  }, { order: 10 });
  const [showAddAccountModal, setShowAddAccountModal] = useState(false);

  // General Ledger state
  const [ledgerAccountId, setLedgerAccountId] = useState('');
  const [ledgerData, setLedgerData] = useState(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  // New Journal Entry Form State
  const [currencies, setCurrencies] = useState([]);
  const [entryForm, setEntryForm] = useState({
    date: new Date().toISOString().split('T')[0],
    reference: '',
    description: '',
    currencyCode: '',
    exchangeRate: '',
    lines: [
      { accountId: '', description: '', debit: 0, credit: 0 },
      { accountId: '', description: '', debit: 0, credit: 0 }
    ]
  });

  // New Account Form State
  const [accountForm, setAccountForm] = useState({
    code: '',
    name: '',
    type: 'ASSET',
    subtype: 'CURRENT_ASSET',
    normal_balance: 'DEBIT',
    notes: ''
  });

  const fetchData = async () => {
    setLoading(true);
    try {
      const accData = await apiRequest('/api/accounts');
      setAccounts(accData);
      apiRequest('/api/fx/currencies').then(setCurrencies).catch(() => setCurrencies([]));
      if (accData.length > 0 && !ledgerAccountId) {
        setLedgerAccountId(accData[0].id);
      }

      if (activeTab === 'journal') {
        const jeData = await apiRequest('/api/journal-entries');
        setJournalEntries(jeData);
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const fetchLedger = async () => {
    if (!ledgerAccountId) return;
    setLedgerLoading(true);
    try {
      const data = await apiRequest(`/api/reports/general-ledger?accountId=${ledgerAccountId}`);
      setLedgerData(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLedgerLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [currentCompany?.id, activeTab, refreshKey]);

  useEffect(() => {
    if (activeTab === 'ledger' && ledgerAccountId) {
      fetchLedger();
    }
  }, [activeTab, ledgerAccountId]);

  // Line calculations for journal entry
  const updateEntryLine = (idx, field, value) => {
    const lines = [...entryForm.lines];
    lines[idx][field] = value;
    if (field === 'debit' && Number(value) > 0) lines[idx].credit = 0;
    if (field === 'credit' && Number(value) > 0) lines[idx].debit = 0;
    setEntryForm({ ...entryForm, lines });
  };

  const addEntryLine = () => {
    setEntryForm({
      ...entryForm,
      lines: [...entryForm.lines, { accountId: '', description: '', debit: 0, credit: 0 }]
    });
  };

  const removeEntryLine = (idx) => {
    if (entryForm.lines.length <= 2) return;
    const lines = entryForm.lines.filter((_, i) => i !== idx);
    setEntryForm({ ...entryForm, lines });
  };

  const baseCurrencyCode = String(currentCompany?.currency_code || 'USD').toUpperCase();
  const activeEntryCurrencyCode = String(entryForm.currencyCode || baseCurrencyCode).toUpperCase();
  const isForeignEntry = activeEntryCurrencyCode !== baseCurrencyCode;
  const activeEntryCurrencyObj = currencies.find((c) => c.code === activeEntryCurrencyCode) || null;
  const parsedEntryRate = isForeignEntry ? Number(entryForm.exchangeRate) : 1;

  const handleEntryCurrencyChange = async (newCode, dateOverride) => {
    const code = String(newCode || baseCurrencyCode).toUpperCase();
    const targetDate = dateOverride || entryForm.date;
    if (code === baseCurrencyCode) {
      setEntryForm((prev) => ({ ...prev, currencyCode: '', exchangeRate: '' }));
      return;
    }
    setEntryForm((prev) => ({ ...prev, currencyCode: code, exchangeRate: '' }));
    try {
      const conv = await apiRequest(
        `/api/fx/convert?amount=1&from=${encodeURIComponent(code)}&to=${encodeURIComponent(baseCurrencyCode)}&date=${encodeURIComponent(targetDate)}`
      );
      if (conv && Number(conv.rate) > 0) {
        setEntryForm((prev) => (prev.currencyCode === code ? { ...prev, exchangeRate: String(conv.rate) } : prev));
      }
    } catch (_) { /* user may enter or configure rate */ }
  };

  const formatEntryValue = (val) => {
    if (!isForeignEntry) return formatCurrency(val);
    return formatForeignMoney(val, activeEntryCurrencyObj || { code: activeEntryCurrencyCode, decimals: 2 });
  };

  const sumDebits = entryForm.lines.reduce((acc, l) => acc + (Number(l.debit) || 0), 0);
  const sumCredits = entryForm.lines.reduce((acc, l) => acc + (Number(l.credit) || 0), 0);
  const balanceDiff = Math.abs(sumDebits - sumCredits);
  const isBalanced = balanceDiff < 0.001 && sumDebits > 0 && (!isForeignEntry || (Number.isFinite(parsedEntryRate) && parsedEntryRate > 0));

  const handlePostJournalEntry = async (e) => {
    e.preventDefault();
    if (!isBalanced) {
      return showToast(t('accounting.unbalanced_toast', { amount: formatEntryValue(balanceDiff) }), 'error');
    }

    try {
      const payload = {
        date: entryForm.date,
        reference: entryForm.reference,
        description: entryForm.description,
        lines: entryForm.lines,
        ...(isForeignEntry ? { currencyCode: activeEntryCurrencyCode, exchangeRate: parsedEntryRate } : {})
      };
      const res = await apiRequest('/api/journal-entries', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      showToast(t('accounting.posted_toast', { number: res.entryNumber }), 'success');
      setShowNewEntryModal(false);
      setEntryForm({
        date: new Date().toISOString().split('T')[0],
        reference: '',
        description: '',
        currencyCode: '',
        exchangeRate: '',
        lines: [
          { accountId: '', description: '', debit: 0, credit: 0 },
          { accountId: '', description: '', debit: 0, credit: 0 }
        ]
      });
      fetchData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleCreateAccount = async (e) => {
    e.preventDefault();
    try {
      await apiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify(accountForm)
      });
      showToast(t('accounting.account_created_toast'), 'success');
      setShowAddAccountModal(false);
      setAccountForm({ code: '', name: '', type: 'ASSET', subtype: 'CURRENT_ASSET', normal_balance: 'DEBIT', notes: '' });
      fetchData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleReverseEntry = async (entryId) => {
    const reason = prompt(t('accounting.reversal_prompt'));
    if (!reason) return;

    try {
      const res = await apiRequest(`/api/journal-entries/${entryId}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason })
      });
      showToast(t('accounting.reversed_toast', { number: res.entryNumber }), 'success');
      fetchData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const viewEntryDetails = async (id) => {
    try {
      const data = await apiRequest(`/api/journal-entries/${id}`);
      setSelectedEntry(data);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">{t('accounting.title')}</h1>
          <p className="text-xs text-slate-500 mt-0.5">{t('accounting.subtitle')}</p>
        </div>

        <div className="flex items-center space-x-2">
          <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs font-medium">
            <button
              onClick={() => setActiveTab('accounts')}
              className={`px-3 py-1.5 rounded-md transition ${
                activeTab === 'accounts' ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('accounting.tab_accounts')}
            </button>
            <button
              onClick={() => setActiveTab('journal')}
              className={`px-3 py-1.5 rounded-md transition ${
                activeTab === 'journal' ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('accounting.tab_journal')}
            </button>
            <button
              onClick={() => setActiveTab('ledger')}
              className={`px-3 py-1.5 rounded-md transition ${
                activeTab === 'ledger' ? 'bg-white text-slate-900 shadow-sm font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('accounting.tab_ledger')}
            </button>
          </div>

          <button
            onClick={() => setShowAddAccountModal(true)}
            className="bg-slate-800 hover:bg-slate-700 text-white px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('accounting.add_account')}</span>
          </button>

          <button
            onClick={() => setShowNewEntryModal(true)}
            className="bg-blue-600 hover:bg-blue-500 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1.5 shadow transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('accounting.new_entry')}</span>
          </button>
        </div>
      </div>

      {/* 1. Chart of Accounts Tab */}
      {activeTab === 'accounts' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <div className="relative w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder={t('common.search')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div className="text-xs text-slate-500 font-medium">{accounts.length} general ledger accounts</div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-bold border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4">{t('common.code')}</th>
                  <th className="py-2.5 px-4">{t('common.name')}</th>
                  <th className="py-2.5 px-4">{t('common.type')}</th>
                  <th className="py-2.5 px-4">{t('accounting.subtype')}</th>
                  <th className="py-2.5 px-4">{t('accounting.normal_balance')}</th>
                  <th className="py-2.5 px-4 text-right">{t('accounting.debit_balance')}</th>
                  <th className="py-2.5 px-4 text-right">{t('accounting.credit_balance')}</th>
                  <th className="py-2.5 px-4 text-right">{t('accounting.net_balance')}</th>
                  <th className="py-2.5 px-4 text-center">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accounts
                  .filter((a) => !search || a.code.includes(search) || a.name.toLowerCase().includes(search.toLowerCase()))
                  .map((a) => (
                    <tr
                      key={a.id}
                      className="hover:bg-slate-50 transition"
                      onContextMenu={(event) => recordMenu.openRecord(event, {
                        type: 'accounts',
                        record: a,
                        nameField: 'name',
                        kindLabel: t('accounting.account'),
                        fields: ['code', 'name', 'type', 'currency_code']
                      })}
                    >
                      <td className="py-3 px-4 font-mono font-bold text-blue-600">{a.code}</td>
                      <td className="py-3 px-4 font-bold text-slate-800">{a.name}</td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700">
                          {a.type}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-500 text-[11px]">{a.subtype}</td>
                      <td className="py-3 px-4 text-slate-600 text-[11px] uppercase font-mono">{a.normal_balance}</td>
                      <td className="py-3 px-4 text-right font-mono text-slate-600">
                        {formatCurrency(a.total_debit)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-600">
                        {formatCurrency(a.total_credit)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-900">
                        {formatCurrency(a.balance)}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <button
                          onClick={() => {
                            setLedgerAccountId(a.id);
                            setActiveTab('ledger');
                          }}
                          className="text-xs text-blue-600 hover:underline font-semibold"
                        >
                          Ledger &rarr;
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. Journal Entries Tab */}
      {activeTab === 'journal' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">{t('accounting.tab_journal')}</h2>
            <div className="text-xs text-slate-500 font-medium">{journalEntries.length} entries posted</div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-bold border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4">{t('accounting.entry_number')}</th>
                  <th className="py-2.5 px-4">{t('common.date')}</th>
                  <th className="py-2.5 px-4">{t('common.reference')}</th>
                  <th className="py-2.5 px-4">{t('accounting.source_type')}</th>
                  <th className="py-2.5 px-4">{t('common.description')}</th>
                  <th className="py-2.5 px-4 text-right">{t('accounting.total_debit')}</th>
                  <th className="py-2.5 px-4 text-right">{t('accounting.total_credit')}</th>
                  <th className="py-2.5 px-4 text-center">{t('common.status')}</th>
                  <th className="py-2.5 px-4 text-center">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {journalEntries.map((je) => (
                  <tr
                    key={je.id}
                    className="hover:bg-slate-50 transition"
                    onContextMenu={(event) => recordMenu.openRecord(event, {
                      type: 'journal_entries',
                      record: je,
                      nameField: 'entry_number',
                      kindLabel: t('accounting.journal_entry'),
                      fields: ['entry_number', 'date', 'reference', 'memo', 'status']
                    })}
                  >
                    <td className="py-3 px-4 font-mono font-bold text-blue-600">{je.entry_number}</td>
                    <td className="py-3 px-4 text-slate-600">{formatDate(je.date)}</td>
                    <td className="py-3 px-4 font-mono text-slate-500">{je.reference || '-'}</td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                        {je.source_type}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-800 max-w-xs truncate">{je.description}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-slate-900">
                      {formatCurrency(je.total_debit)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-slate-900">
                      {formatCurrency(je.total_credit)}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ${
                          je.status === 'POSTED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {je.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <div className="flex items-center justify-center space-x-1.5">
                        <button
                          onClick={() => viewEntryDetails(je.id)}
                          className="px-2 py-1 rounded text-[10px] font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition"
                        >
                          Details
                        </button>
                        {je.status === 'POSTED' && (
                          <button
                            onClick={() => handleReverseEntry(je.id)}
                            title={t('accounting.reverse_void')}
                            className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. General Ledger Explorer Tab */}
      {activeTab === 'ledger' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center space-x-3 w-full sm:w-auto">
              <span className="text-xs font-bold text-slate-700">{t('accounting.account_label')}</span>
              <select
                value={ledgerAccountId}
                onChange={(e) => setLedgerAccountId(e.target.value)}
                className="px-3 py-1.5 border border-slate-300 rounded-md text-xs font-medium focus:outline-none focus:ring-1 focus:ring-blue-500 w-full sm:w-80"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} - {a.name} ({a.type})
                  </option>
                ))}
              </select>
            </div>

            {ledgerData && (
              <div className="flex items-center space-x-4 text-xs">
                <div>
                  <span className="text-slate-500">{t('accounting.opening_label')} </span>
                  <span className="font-bold font-mono text-slate-800">
                    {formatCurrency(ledgerData.openingBalance)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">{t('accounting.net_closing_label')} </span>
                  <span className="font-bold font-mono text-blue-700 text-sm">
                    {formatCurrency(ledgerData.closingBalance)}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] font-bold border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4">{t('common.date')}</th>
                  <th className="py-2.5 px-4">{t('accounting.entry_number')}</th>
                  <th className="py-2.5 px-4">{t('common.reference')}</th>
                  <th className="py-2.5 px-4">{t('common.description')}</th>
                  <th className="py-2.5 px-4 text-right">{t('accounting.debit')}</th>
                  <th className="py-2.5 px-4 text-right">{t('accounting.credit')}</th>
                  <th className="py-2.5 px-4 text-right">{t('accounting.running_balance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledgerLoading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      {t('common.loading')}
                    </td>
                  </tr>
                ) : ledgerData?.entries && ledgerData.entries.length > 0 ? (
                  ledgerData.entries.map((line) => (
                    <tr key={line.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 text-slate-600">{formatDate(line.date)}</td>
                      <td className="py-2.5 px-4 font-mono font-bold text-blue-600">{line.entryNumber}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-500">{line.reference || '-'}</td>
                      <td className="py-2.5 px-4 text-slate-800 font-medium">{line.description}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-medium text-slate-700">
                        {line.debit > 0 ? formatCurrency(line.debit) : '-'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-medium text-slate-700">
                        {line.credit > 0 ? formatCurrency(line.credit) : '-'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">
                        {formatCurrency(line.runningBalance)}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      No ledger lines for this account yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* New Manual Journal Entry Modal */}
      {showNewEntryModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full my-8 overflow-hidden">
            <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
              <h3 className="font-bold text-sm flex items-center space-x-2">
                <BookOpen className="w-4 h-4 text-blue-400" />
                <span>{t('accounting.new_entry')}</span>
              </h3>
              <button
                onClick={() => setShowNewEntryModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePostJournalEntry} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-lg border border-slate-200">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('common.date')} *</label>
                  <input
                    type="date"
                    required
                    value={entryForm.date}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setEntryForm({ ...entryForm, date: nextDate });
                      if (isForeignEntry) handleEntryCurrencyChange(activeEntryCurrencyCode, nextDate);
                    }}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('common.reference')}</label>
                  <input
                    type="text"
                    value={entryForm.reference}
                    onChange={(e) => setEntryForm({ ...entryForm, reference: e.target.value })}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono"
                    placeholder={t('common.memo_or_voucher')}
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('common.description')} *</label>
                  <input
                    type="text"
                    required
                    value={entryForm.description}
                    onChange={(e) => setEntryForm({ ...entryForm, description: e.target.value })}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                    placeholder={t('accounting.txn_purpose_placeholder')}
                  />
                </div>
              </div>

              {/* Optional Transaction Currency & Effective Exchange Rate */}
              {currencies.length > 1 && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-blue-50 p-3.5 rounded-lg border border-blue-200">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">{t('common.currency')}</label>
                    <select
                      value={activeEntryCurrencyCode}
                      onChange={(e) => handleEntryCurrencyChange(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono"
                    >
                      {currencies.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code} — {c.name}{c.is_base ? ` (${t('currencies.base_badge')})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  {isForeignEntry && (
                    <>
                      <div>
                        <label className="block text-slate-700 font-semibold mb-1">
                          {t('currencies.exchange_rate')} (1 {activeEntryCurrencyCode} = ? {baseCurrencyCode}) *
                        </label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          required
                          value={entryForm.exchangeRate}
                          onChange={(e) => setEntryForm({ ...entryForm, exchangeRate: e.target.value })}
                          className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono"
                          placeholder={'0.0000'}
                        />
                      </div>
                      <div className="flex flex-col justify-center text-slate-700">
                        <span className="text-[11px] font-semibold text-slate-500">{t('currencies.base_equivalent')}</span>
                        <span className="font-mono font-bold text-slate-900">
                          {Number.isFinite(parsedEntryRate) && parsedEntryRate > 0
                            ? formatCurrency(sumDebits * parsedEntryRate)
                            : '—'}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Journal Lines Table */}
              <div>
                <div className="flex justify-between items-center mb-2">
                  <h4 className="font-bold text-slate-700">{t('accounting.journal_lines')}</h4>
                  <button
                    type="button"
                    onClick={addEntryLine}
                    className="text-blue-600 hover:text-blue-700 font-semibold text-xs flex items-center space-x-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('accounting.add_line')}</span>
                  </button>
                </div>

                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-left">
                    <thead className="bg-slate-100 text-slate-600 uppercase text-[10px] font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 w-5/12">{t('accounting.select_account')} *</th>
                        <th className="py-2 px-3 w-3/12">{t('common.description')}</th>
                        <th className="py-2 px-3 text-right w-2/12">{t('accounting.debit')} ({activeEntryCurrencyCode})</th>
                        <th className="py-2 px-3 text-right w-2/12">{t('accounting.credit')} ({activeEntryCurrencyCode})</th>
                        <th className="py-2 px-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {entryForm.lines.map((line, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="py-2 px-3">
                            <select
                              required
                              value={line.accountId}
                              onChange={(e) => updateEntryLine(idx, 'accountId', e.target.value)}
                              className="w-full px-2 py-1.5 border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-500 font-medium"
                            >
                              <option value="">— {t('common.choose_account')} —</option>
                              {accounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.code} - {a.name} ({a.type})
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              value={line.description}
                              onChange={(e) => updateEntryLine(idx, 'description', e.target.value)}
                              className="w-full px-2 py-1.5 border border-slate-200 rounded"
                              placeholder={t('common.line_narrative')}
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            {/* No minimum: an accounting correction is a negative on the side being reduced.
                                The entry must still balance before it will post. */}
                            <input
                              type="number"
                              step="any"
                              value={line.debit || ''}
                              onChange={(e) => updateEntryLine(idx, 'debit', e.target.value)}
                              className="w-full px-2 py-1.5 text-right border border-slate-300 rounded font-mono font-medium focus:outline-none focus:ring-1 focus:ring-blue-500"
                              placeholder="0.00"
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            {/* No minimum: an accounting correction is a negative on the side being reduced.
                                The entry must still balance before it will post. */}
                            <input
                              type="number"
                              step="any"
                              value={line.credit || ''}
                              onChange={(e) => updateEntryLine(idx, 'credit', e.target.value)}
                              className="w-full px-2 py-1.5 text-right border border-slate-300 rounded font-mono font-medium focus:outline-none focus:ring-1 focus:ring-blue-500"
                              placeholder="0.00"
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => removeEntryLine(idx)}
                              className="text-slate-400 hover:text-rose-600 p-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-50 border-t border-slate-200 font-bold">
                      <tr>
                        <td colSpan={2} className="py-2.5 px-3 text-right text-slate-600">
                          Totals:
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-900">
                          {formatEntryValue(sumDebits)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-900">
                          {formatEntryValue(sumCredits)}
                        </td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* Real-time Balancing Indicator */}
              <div
                className={`p-3 rounded-lg border flex items-center justify-between text-xs font-semibold ${
                  isBalanced
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-rose-50 border-rose-300 text-rose-800'
                }`}
              >
                <div className="flex items-center space-x-2">
                  {isBalanced ? <CheckCircle className="w-4 h-4 text-emerald-600" /> : <AlertCircle className="w-4 h-4 text-rose-600" />}
                  <span>
                    {isBalanced
                      ? t('accounting.balanced')
                      : `${t('accounting.unbalanced')}: Difference is ${formatCurrency(balanceDiff)}`}
                  </span>
                </div>
                <div className="font-mono">{t('common.total')}: {formatCurrency(sumDebits)}</div>
              </div>

              <div className="border-t border-slate-200 pt-4 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowNewEntryModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 transition font-medium"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={!isBalanced}
                  className={`px-6 py-2 rounded-md font-semibold transition shadow ${
                    isBalanced
                      ? 'bg-blue-600 hover:bg-blue-500 text-white cursor-pointer'
                      : 'bg-slate-300 text-slate-700 cursor-not-allowed'
                  }`}
                >
                  {t('common.post_now')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Journal Entry Viewer Details Modal */}
      {selectedEntry && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-bold text-sm">{t('accounting.journal_entry_hash')}{selectedEntry.entry_number}</h3>
              <button
                onClick={() => setSelectedEntry(null)}
                className="text-slate-400 hover:text-white p-1 rounded transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3 rounded-lg border border-slate-200">
                <div>
                  <div className="text-slate-500">{t('common.date')}: {formatDate(selectedEntry.date)}</div>
                  <div className="text-slate-500">{t('accounting.source')} {selectedEntry.source_type}</div>
                  <div className="text-slate-500">{t('common.reference')}: {selectedEntry.reference || '-'}</div>
                </div>
                <div className="text-right">
                  <div className="font-bold text-slate-800">{t('common.status')}: {selectedEntry.status}</div>
                  <div className="font-mono font-bold text-blue-700 text-sm mt-1">
                    Amount: {formatCurrency(selectedEntry.total_debit)}
                  </div>
                </div>
              </div>

              <div>
                <h4 className="font-bold text-slate-700 mb-2">{t('accounting.accounting_lines')}</h4>
                <table className="w-full text-left border border-slate-200 rounded-lg overflow-hidden">
                  <thead className="bg-slate-100 text-slate-600 uppercase text-[10px] font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">{t('accounting.account')}</th>
                      <th className="py-2 px-3">{t('common.description')}</th>
                      <th className="py-2 px-3 text-right">{t('accounting.debit')}</th>
                      <th className="py-2 px-3 text-right">{t('accounting.credit')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedEntry.lines &&
                      selectedEntry.lines.map((l) => (
                        <tr key={l.id}>
                          <td className="py-2 px-3 font-semibold text-slate-800">
                            {l.account_code} - {l.account_name}
                          </td>
                          <td className="py-2 px-3 text-slate-600">{l.description}</td>
                          <td className="py-2 px-3 text-right font-mono font-medium text-slate-800">
                            {l.debit > 0 ? formatCurrency(l.debit) : '-'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-medium text-slate-800">
                            {l.credit > 0 ? formatCurrency(l.credit) : '-'}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Account Modal */}
      {showAddAccountModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-bold text-sm">{t('accounting.add_new_account')}</h3>
              <button
                onClick={() => setShowAddAccountModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateAccount} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('accounting.account_code')} *</label>
                  <input
                    type="text"
                    required
                    value={accountForm.code}
                    onChange={(e) => setAccountForm({ ...accountForm, code: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono font-bold"
                    placeholder="e.g. 6045"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('accounting.normal_balance')} *</label>
                  <select
                    value={accountForm.normal_balance}
                    onChange={(e) => setAccountForm({ ...accountForm, normal_balance: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500 font-semibold"
                  >
                    <option value="DEBIT">{t('accounting.debit_upper')}</option>
                    <option value="CREDIT">{t('accounting.credit_upper')}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">{t('accounting.account_name')} *</label>
                <input
                  type="text"
                  required
                  value={accountForm.name}
                  onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                  placeholder={t('accounting.eg_account_name')}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('accounting.account_type')} *</label>
                  <select
                    value={accountForm.type}
                    onChange={(e) => setAccountForm({ ...accountForm, type: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="ASSET">{t('accounting.type_asset')}</option>
                    <option value="LIABILITY">{t('accounting.type_liability')}</option>
                    <option value="EQUITY">{t('accounting.type_equity')}</option>
                    <option value="REVENUE">{t('accounting.type_revenue')}</option>
                    <option value="COGS">{t('accounting.type_cogs')}</option>
                    <option value="EXPENSE">{t('accounting.type_expense')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">{t('accounting.subtype')}</label>
                  <input
                    type="text"
                    value={accountForm.subtype}
                    onChange={(e) => setAccountForm({ ...accountForm, subtype: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="border-t border-slate-200 pt-3 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowAddAccountModal(false)}
                  className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 transition font-medium"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-md transition font-semibold"
                >
                  {t('common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
