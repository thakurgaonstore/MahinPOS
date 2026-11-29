import React, { useState, useEffect } from 'react';
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp
} from 'firebase/firestore';
import { db } from '../../firebase/config';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { toast } from 'react-hot-toast';
import { MdAddCircle, MdDelete, MdTrendingUp, MdSearch, MdAccountBalanceWallet } from 'react-icons/md';
import { ACCOUNT_KEYS, creditAccountFromOtherIncome, debitAccountFromExpense } from '../../utils/financialAccountsManager';

const INCOME_CATEGORIES = [
  'বিকাশ / নগদ / MFS কমিশন',
  'ফ্লেক্সিলোড কমিশন',
  'এজেন্ট ব্যাংকিং কমিশন',
  'পুরাতন কার্টুন / পেপার / স্ক্র্যাপ বিক্রি',
  'সার্ভিস / ডেলিভারি চার্জ আয়',
  'অন্যান্য আয়'
];

const OtherIncomeManager = () => {
  const { userProfile } = useAuth();
  const shopId = userProfile?.shopId || 'main-shop';
  const operatorName = userProfile?.name || userProfile?.email || 'Admin';

  const [incomes, setIncomes] = useState([]);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(INCOME_CATEGORIES[0]);
  const [amount, setAmount] = useState('');
  const [account, setAccount] = useState('cash');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [note, setNote] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!shopId) return;
    const q = query(
      collection(db, 'shops', shopId, 'other_incomes'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const unsub = onSnapshot(q, (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      setIncomes(list);
    }, (err) => {
      console.error('Other income listener error:', err);
    });
    return () => unsub();
  }, [shopId]);

  const handleAddIncome = async (e) => {
    e.preventDefault();
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      toast.error('সঠিক টাকার পরিমাণ লিখুন');
      return;
    }
    const finalTitle = title.trim() || category;
    setSaving(true);
    try {
      await addDoc(collection(db, 'shops', shopId, 'other_incomes'), {
        title: finalTitle,
        category,
        amount: numAmount,
        account,
        accountName: ACCOUNT_KEYS[account]?.nameBn || account,
        date,
        note: note.trim(),
        recordedBy: operatorName,
        createdAt: serverTimestamp()
      });

      await creditAccountFromOtherIncome(shopId, account, numAmount, finalTitle, operatorName);

      toast.success('অন্যান্য আয় সফলভাবে যোগ হয়েছে ও অ্যাকাউন্টে জমা হয়েছে!');
      setTitle('');
      setAmount('');
      setNote('');
    } catch (err) {
      console.error('Add other income error:', err);
      toast.error('আয় সেভ করতে সমস্যা হয়েছে');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item) => {
    if (!window.confirm(`"${item.title}" (${formatCurrency(item.amount)}) এন্ট্রিটি মুছে ফেলতে চান? এটি অ্যাকাউন্ট ব্যালান্স থেকেও সমন্বয় হবে।`)) {
      return;
    }
    try {
      await deleteDoc(doc(db, 'shops', shopId, 'other_incomes', item.id));
      if (item.account && item.amount) {
        await debitAccountFromExpense(shopId, item.account, item.amount);
      }
      toast.success('এন্ট্রি মুছে ফেলা হয়েছে');
    } catch (err) {
      console.error('Delete other income error:', err);
      toast.error('মুছে ফেলতে সমস্যা হয়েছে');
    }
  };

  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  const monthPrefix = todayStr.slice(0, 7);

  const todayTotal = incomes
    .filter((i) => (i.date || '') === todayStr)
    .reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const monthTotal = incomes
    .filter((i) => (i.date || '').startsWith(monthPrefix))
    .reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const allTotal = incomes.reduce((s, i) => s + (Number(i.amount) || 0), 0);

  const filteredIncomes = incomes.filter((i) => {
    if (!searchTerm.trim()) return true;
    const q = searchTerm.toLowerCase();
    return (
      (i.title || '').toLowerCase().includes(q) ||
      (i.category || '').toLowerCase().includes(q) ||
      (i.note || '').toLowerCase().includes(q)
    );
  });

  return (
    <div>
      {/* Header */}
      <div style={{ marginBottom: '20px' }}>
        <h1 style={{ fontSize: '24px', fontWeight: '800', color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
          <MdTrendingUp color="#059669" /> অন্যান্য আয় ও কমিশন (Other Income — ১০০% লাভ)
        </h1>
        <p style={{ fontSize: '14px', color: '#64748b', margin: '4px 0 0' }}>
          বিকাশ/নগদ/ফ্লেক্সিলোড/এজেন্ট ব্যাংক/MFS কমিশন, পুরাতন কার্টুন/পেপার বিক্রি বা যেকোনো অতিরিক্ত আয় এন্ট্রি করুন (সরাসরি নিট লাভে ও অ্যাকাউন্ট ব্যালান্সে যোগ হবে)
        </p>
      </div>

      {/* Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '22px' }}>
        <div style={{ background: '#ecfdf5', padding: '16px', borderRadius: '14px', border: '1px solid #a7f3d0' }}>
          <div style={{ fontSize: '12px', fontWeight: '700', color: '#047857' }}>আজকের অন্যান্য আয়</div>
          <div style={{ fontSize: '22px', fontWeight: '900', color: '#065f46', marginTop: '4px' }}>{formatCurrency(todayTotal)}</div>
        </div>
        <div style={{ background: '#eff6ff', padding: '16px', borderRadius: '14px', border: '1px solid #bfdbfe' }}>
          <div style={{ fontSize: '12px', fontWeight: '700', color: '#1d4ed8' }}>চলতি মাসের অন্যান্য আয়</div>
          <div style={{ fontSize: '22px', fontWeight: '900', color: '#1e3a8a', marginTop: '4px' }}>{formatCurrency(monthTotal)}</div>
        </div>
        <div style={{ background: '#f8fafc', padding: '16px', borderRadius: '14px', border: '1px solid #cbd5e1' }}>
          <div style={{ fontSize: '12px', fontWeight: '700', color: '#475569' }}>মোট রেকর্ডকৃত আয় (১০০% নিট লাভ)</div>
          <div style={{ fontSize: '22px', fontWeight: '900', color: '#0f172a', marginTop: '4px' }}>{formatCurrency(allTotal)}</div>
        </div>
      </div>

      {/* Main Split Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px', alignItems: 'start' }}>
        {/* Left: Add Income Form */}
        <div style={{ background: '#ffffff', borderRadius: '16px', border: '1px solid #e2e8f0', padding: '20px' }}>
          <h3 style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a', margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <MdAddCircle color="#059669" /> নতুন অন্যান্য আয় যোগ করুন
          </h3>
          <form onSubmit={handleAddIncome} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#334155', marginBottom: '4px' }}>আয়ের খাত / ক্যাটাগরি</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontWeight: '700' }}
              >
                {INCOME_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#334155', marginBottom: '4px' }}>বিবরণ / শিরোনাম (ঐচ্ছিক)</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="যেমন: নভেম্বরের বিকাশ কমিশন বা কার্টুন বিক্রি"
                style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#334155', marginBottom: '4px' }}>টাকার পরিমাণ (৳) *</label>
                <input
                  type="number"
                  step="any"
                  min="1"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1.5px solid #10b981', fontSize: '15px', fontWeight: '800' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#334155', marginBottom: '4px' }}>তারিখ</label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#334155', marginBottom: '4px' }}>কোন অ্যাকাউন্টে টাকা জমা হয়েছে?</label>
              <select
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px', fontWeight: '700' }}
              >
                <option value="cash">💵 ক্যাশ (হাতে নগদ/ড্রয়ার)</option>
                <option value="bkash">📱 বিকাশ (bKash)</option>
                <option value="nagad">🟠 নগদ (Nagad)</option>
                <option value="other_mfs">📲 অন্যান্য MFS</option>
                <option value="agent_bank">🏛️ এজেন্ট ব্যাংক</option>
                <option value="flexiload">📶 ফ্লেক্সিলোড ব্যালান্স</option>
                <option value="bank">🏦 ব্যাংক অ্যাকাউন্ট</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#334155', marginBottom: '4px' }}>নোট (ঐচ্ছিক)</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="অতিরিক্ত তথ্য..."
                style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              style={{
                padding: '11px',
                borderRadius: '10px',
                border: 'none',
                background: '#059669',
                color: '#ffffff',
                fontWeight: '800',
                fontSize: '14px',
                cursor: 'pointer'
              }}
            >
              {saving ? 'সেভ হচ্ছে...' : '+ আয় যোগ করুন ও অ্যাকাউন্টে জমা দিন'}
            </button>
          </form>
        </div>

        {/* Right: Income History Table */}
        <div style={{ background: '#ffffff', borderRadius: '16px', border: '1px solid #e2e8f0', padding: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
            <h3 style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <MdAccountBalanceWallet color="#2563eb" /> অন্যান্য আয়ের তালিকা ({filteredIncomes.length})
            </h3>
            <div style={{ position: 'relative', minWidth: '200px' }}>
              <MdSearch size={17} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="খুঁজুন..."
                style={{ width: '100%', padding: '7px 10px 7px 32px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
              />
            </div>
          </div>

          <div className="table-responsive">
            <table className="pos-table" style={{ width: '100%', fontSize: '13px' }}>
              <thead>
                <tr>
                  <th>তারিখ</th>
                  <th>বিবরণ ও খাত</th>
                  <th>অ্যাকাউন্ট</th>
                  <th>পরিমাণ</th>
                  <th>অ্যাকশন</th>
                </tr>
              </thead>
              <tbody>
                {filteredIncomes.map((item) => (
                  <tr key={item.id}>
                    <td style={{ fontSize: '12px', color: '#64748b', whiteSpace: 'nowrap' }}>{formatDate(item.date || item.createdAt)}</td>
                    <td>
                      <div style={{ fontWeight: '700', color: '#0f172a' }}>{item.title}</div>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>{item.category}{item.note ? ` • ${item.note}` : ''}</div>
                    </td>
                    <td style={{ fontSize: '12px', color: '#334155' }}>{item.accountName || item.account}</td>
                    <td style={{ fontWeight: '800', color: '#059669' }}>+{formatCurrency(item.amount)}</td>
                    <td>
                      <button
                        onClick={() => handleDelete(item)}
                        title="মুছে ফেলুন"
                        style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '6px', padding: '5px 8px', cursor: 'pointer' }}
                      >
                        <MdDelete size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredIncomes.length === 0 && (
                  <tr>
                    <td colSpan="5" style={{ textAlign: 'center', padding: '28px', color: '#94a3b8' }}>
                      এখনো কোনো অন্যান্য আয় রেকর্ড করা হয়নি
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OtherIncomeManager;
