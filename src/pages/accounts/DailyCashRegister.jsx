import React, { useState, useEffect } from 'react';
import {
  collection,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  Timestamp,
  addDoc,
  serverTimestamp
} from 'firebase/firestore';
import { db } from '../../firebase/config';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, formatDateTime } from '../../utils/formatters';
import { toast } from 'react-hot-toast';
import {
  MdPayments,
  MdArrowDownward,
  MdArrowUpward,
  MdHistory,
  MdCheckCircle,
  MdAssignmentReturn
} from 'react-icons/md';
import AccountBalancesCardGrid from '../../components/accounts/AccountBalancesCardGrid';
import { subscribeToAccountTransactions, ACCOUNT_KEYS } from '../../utils/financialAccountsManager';

const DailyCashRegister = () => {
  const { userProfile, currentUser } = useAuth();
  const shopId = userProfile?.shopId || 'main-shop';
  const role = userProfile?.role || 'cashier';
  const isOwnerOrManager =
    role === 'shop_admin' ||
    role === 'manager' ||
    role === 'accountant' ||
    userProfile?.isImpersonating;

  const staffKey = userProfile?.staffId || currentUser?.uid || 'staff';
  const staffDisplayName = userProfile?.name || userProfile?.email || 'Salesman';

  const [openingCash, setOpeningCash] = useState(
    () => localStorage.getItem(`openingCash_${shopId}_${isOwnerOrManager ? 'owner' : staffKey}`) || '0'
  );
  const [localResetMs, setLocalResetMs] = useState(
    () => Number(localStorage.getItem(`shiftResetMs_${shopId}_${staffKey}`) || 0)
  );
  const [sales, setSales] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [returnsList, setReturnsList] = useState([]);
  const [dueCollections, setDueCollections] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [handovers, setHandovers] = useState([]);
  const [handoverNote, setHandoverNote] = useState('');
  const [submittingHandover, setSubmittingHandover] = useState(false);

  useEffect(() => {
    if (!shopId) return;

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayTimestamp = Timestamp.fromDate(startOfToday);

    // Real-time today's sales
    const qSales = query(
      collection(db, 'shops', shopId, 'sales'),
      where('createdAt', '>=', todayTimestamp)
    );
    const unsubSales = onSnapshot(qSales, (snap) => {
      const list = [];
      snap.forEach((d) => list.push(d.data()));
      setSales(list);
    });

    // Real-time today's returns (cash refunds)
    const qRet = query(
      collection(db, 'shops', shopId, 'returns'),
      where('createdAt', '>=', todayTimestamp)
    );
    const unsubRet = onSnapshot(qRet, (snap) => {
      const list = [];
      snap.forEach((d) => list.push(d.data()));
      setReturnsList(list);
    }, () => {});

    // Real-time today's customer due collections
    const qDueCol = query(
      collection(db, 'shops', shopId, 'customer_transactions'),
      where('createdAt', '>=', todayTimestamp)
    );
    const unsubDueCol = onSnapshot(qDueCol, (snap) => {
      const list = [];
      snap.forEach((d) => {
        const data = d.data();
        if (data.type === 'payment') list.push(data);
      });
      setDueCollections(list);
    }, () => {});

    // Owner/Manager only: Expenses, Account Transactions, and Shift Handover History
    let unsubExp = () => {};
    let unsubTx = () => {};
    if (isOwnerOrManager) {
      const qExp = query(
        collection(db, 'shops', shopId, 'expenses'),
        where('createdAt', '>=', todayTimestamp)
      );
      unsubExp = onSnapshot(qExp, (snap) => {
        const list = [];
        snap.forEach((d) => list.push(d.data()));
        setExpenses(list);
      });

      unsubTx = subscribeToAccountTransactions(shopId, (list) => {
        setTransactions(list);
      }, 40);
    }

    const qHandovers = query(
      collection(db, 'shops', shopId, 'shift_handovers'),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    const unsubHandovers = onSnapshot(qHandovers, (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      setHandovers(list);
    }, () => {});

    return () => {
      unsubSales();
      unsubRet();
      unsubDueCol();
      unsubExp();
      unsubTx();
      unsubHandovers();
    };
  }, [shopId, isOwnerOrManager]);

  const getMillis = (ts) => {
    if (!ts) return 0;
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (ts.seconds) return ts.seconds * 1000;
    const d = new Date(ts).getTime();
    return Number.isNaN(d) ? 0 : d;
  };

  // Determine active shift start for salesman (resets right after each handover so next shift starts fresh)
  const myHandovers = handovers.filter(
    (h) => h.staffId === staffKey || h.staffName === staffDisplayName
  );
  const lastServerHandoverMs = myHandovers.length > 0 ? getMillis(myHandovers[0].createdAt) : 0;
  const activeShiftStartMs = isOwnerOrManager
    ? 0
    : Math.max(lastServerHandoverMs, localResetMs);

  // Filter records to current salesman AND current active shift if not Owner/Manager
  const isMyRecord = (rec) => {
    if (isOwnerOrManager) return true;
    const matchId = userProfile?.staffId && (rec.salesmanId === userProfile.staffId || rec.cashierId === userProfile.staffId);
    const matchUid = currentUser?.uid && (rec.salesmanId === currentUser.uid || rec.cashierId === currentUser.uid);
    const matchName =
      userProfile?.name &&
      (rec.salesmanName === userProfile.name ||
        rec.cashierName === userProfile.name ||
        rec.recordedBy === userProfile.name);
    if (!(matchId || matchUid || matchName)) return false;
    if (activeShiftStartMs > 0) {
      const recMs = getMillis(rec.createdAt);
      if (recMs > 0 && recMs <= activeShiftStartMs) return false;
    }
    return true;
  };

  const myTodaySales = sales.filter(isMyRecord);
  const myTodayReturns = returnsList.filter(isMyRecord);
  const myTodayDueCollections = dueCollections.filter(isMyRecord);

  const isCashMethod = (m = '') => {
    const lower = m.toLowerCase();
    return lower.includes('cash') || lower.includes('নগদ') || lower === '';
  };

  // Cash In from Sales
  const cashSales = myTodaySales
    .filter((s) => isCashMethod(s.paymentMethod || 'Cash'))
    .reduce((a, s) => a + (Number(s.paidAmount) || 0), 0);

  // Credit / Due Sales (বাকি বিক্রি)
  const dueSales = myTodaySales.reduce((a, s) => {
    const due = s.dueAmount !== undefined
      ? Number(s.dueAmount) || 0
      : Math.max(0, (Number(s.totalAmount) || 0) - (Number(s.paidAmount) || 0));
    return a + due;
  }, 0);

  // Digital Sales (বিকাশ/নগদ/কার্ড/ব্যাংক বিক্রি)
  const digitalSales = myTodaySales
    .filter((s) => !isCashMethod(s.paymentMethod || 'Cash') && !(s.paymentMethod || '').toLowerCase().includes('due'))
    .reduce((a, s) => a + (Number(s.paidAmount) || 0), 0);

  const totalSalesAmount = cashSales + dueSales + digitalSales;

  // Customer Due Collections (নগদ + ডিজিটাল বাকি আদায়)
  const cashDueCollected = myTodayDueCollections
    .filter((d) => isCashMethod(d.paymentMethod || 'Cash'))
    .reduce((a, d) => a + (Number(d.paidAmount) || 0), 0);

  const digitalDueCollected = myTodayDueCollections
    .filter((d) => !isCashMethod(d.paymentMethod || 'Cash'))
    .reduce((a, d) => a + (Number(d.paidAmount) || 0), 0);

  const totalDueCollected = cashDueCollected + digitalDueCollected;

  // Digital Collections (bKash, Nagad, Card/Bank) for shift audit
  const digitalCollected = digitalSales + digitalDueCollected;

  // Returns & Refunds
  const returnCount = myTodayReturns.length;
  const totalReturnAmount = myTodayReturns.reduce((a, r) => a + (Number(r.totalRefundAmount) || 0), 0);
  const cashRefunds = myTodayReturns
    .filter((r) => isCashMethod(r.refundMethod || 'Cash'))
    .reduce((a, r) => a + (Number(r.totalRefundAmount) || 0), 0);

  // Cash Out from Shop Expenses (Owner/Manager view only)
  const todayExpenses = isOwnerOrManager
    ? expenses.reduce((a, e) => a + (Number(e.amount) || 0), 0)
    : 0;

  const numOpening = Number(openingCash) || 0;
  const totalCashIn = cashSales + cashDueCollected;
  const totalCashOut = cashRefunds + todayExpenses;
  const closingCash = numOpening + totalCashIn - totalCashOut;

  const handleSaveOpening = () => {
    localStorage.setItem(`openingCash_${shopId}_${isOwnerOrManager ? 'owner' : staffKey}`, openingCash);
    toast.success('শুরুর ক্যাশ সেভ করা হয়েছে');
  };

  const handleSubmitHandover = async () => {
    if (!window.confirm(`আপনি কি ডিউটি শেষের রিপোর্ট ও নগদ ক্যাশ ${formatCurrency(closingCash)} Shop Admin/Manager-এর ইনবক্সে জমা দিতে চান?`)) return;
    setSubmittingHandover(true);
    try {
      await addDoc(collection(db, 'shops', shopId, 'shift_handovers'), {
        staffId: staffKey,
        staffName: staffDisplayName,
        role,
        openingCash: numOpening,
        cashSales,
        dueSales,
        digitalSales,
        totalSalesAmount,
        salesCount: myTodaySales.length,
        cashDueCollected,
        digitalDueCollected,
        totalDueCollected,
        digitalCollected,
        returnCount,
        totalReturnAmount,
        cashRefunds,
        handoverCash: closingCash,
        note: handoverNote.trim(),
        status: 'pending',
        date: new Date().toISOString().slice(0, 10),
        createdAt: serverTimestamp()
      });
      const nowMs = Date.now();
      localStorage.setItem(`shiftResetMs_${shopId}_${staffKey}`, String(nowMs));
      setLocalResetMs(nowMs);
      if (!isOwnerOrManager) {
        localStorage.setItem(`openingCash_${shopId}_${staffKey}`, '0');
        setOpeningCash('0');
      }
      toast.success('ডিউটি রিপোর্ট ইনবক্সে পাঠানো হয়েছে এবং আপনার নতুন শিফট শুরু হয়েছে!');
      setHandoverNote('');
    } catch (err) {
      console.error('Handover error:', err);
      toast.error('হিসাব জমা দিতে সমস্যা হয়েছে');
    } finally {
      setSubmittingHandover(false);
    }
  };

  return (
    <div>
      {/* Page Header */}
      <div style={{ marginBottom: '20px' }}>
        <h1 style={{ fontSize: '24px', fontWeight: '800', color: '#0f172a' }}>
          {isOwnerOrManager
            ? 'দৈনিক ক্যাশ ও ব্যাংক খাতা (Cash & Multi-Account Ledger)'
            : 'ডিউটি ক্যাশ ও কালেকশন হিসাব (Shift Handover)'}
        </h1>
        <p style={{ fontSize: '14px', color: '#64748b' }}>
          {isOwnerOrManager
            ? 'দোকানের সকল অ্যাকাউন্ট ব্যালান্স, ব্যাংক টু ক্যাশ ট্রান্সফার, Add Money ও দৈনিক ক্যাশ ড্রয়ার ট্র্যাকার'
            : 'আপনার ডিউটি শুরুর ক্যাশ, বিক্রয় ও বাকি আদায় কালেকশন, রিটার্ন রিফান্ড এবং দিনশেষে বুঝিয়ে দেওয়ার ক্যাশ হিসাব'}
        </p>
      </div>

      {/* 1. Owner/Manager ONLY: All Account Balances Grid */}
      {isOwnerOrManager && (
        <AccountBalancesCardGrid
          shopId={shopId}
          userProfile={userProfile}
          isOwner={isOwnerOrManager}
        />
      )}

      {/* 2. Today's Physical Cash Drawer / Salesman Shift Handover Section */}
      <div style={{
        background: '#ffffff',
        borderRadius: '16px',
        border: '1px solid #e2e8f0',
        padding: '20px',
        marginBottom: '24px',
        boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a', margin: 0 }}>
              {isOwnerOrManager
                ? "আজকের ক্যাশ ড্রয়ার ইন-আউট হিসাব (Today's Cash Drawer)"
                : `আমার ডিউটি ক্যাশ ড্রয়ার (${staffDisplayName})`}
            </h3>
            <span style={{ fontSize: '12px', color: '#64748b' }}>
              {isOwnerOrManager
                ? 'প্রারম্ভিক ক্যাশ + নগদ বিক্রয় + বাকি আদায় - রিটার্ন রিফান্ড - দোকান খরচ'
                : 'শুরুর ক্যাশ + নগদ বিক্রয় + বাকি আদায় - রিটার্ন রিফান্ড = দিনশেষে বুঝিয়ে দেওয়ার ক্যাশ'}
            </span>
          </div>

          {/* Opening Cash Input */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '12px', fontWeight: '700', color: '#475569' }}>শুরুর ক্যাশ (Opening):</span>
            <input
              type="number"
              value={openingCash}
              onChange={(e) => setOpeningCash(e.target.value)}
              placeholder="0.00"
              style={{
                width: '120px',
                padding: '7px 10px',
                borderRadius: '6px',
                border: '1.5px solid #cbd5e1',
                fontSize: '14px',
                fontWeight: '800',
                outline: 'none',
                textAlign: 'right'
              }}
            />
            <button
              onClick={handleSaveOpening}
              style={{
                padding: '7px 14px',
                borderRadius: '6px',
                border: 'none',
                background: '#2563eb',
                color: '#fff',
                fontSize: '12px',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              সেভ
            </button>
          </div>
        </div>

        {/* Cash Flow Summary Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px' }}>
          <div style={{ background: '#f8fafc', padding: '16px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
            <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '700' }}>১. শুরুর ক্যাশ (Opening)</span>
            <div style={{ fontSize: '20px', fontWeight: '800', color: '#0f172a', marginTop: '4px' }}>{formatCurrency(numOpening)}</div>
          </div>

          <div style={{ background: '#f0fdf4', padding: '16px', borderRadius: '12px', border: '1px solid #bbf7d0' }}>
            <span style={{ fontSize: '12px', color: '#15803d', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <MdArrowDownward size={16} /> ২. নগদ বিক্রয় + বাকি আদায়
            </span>
            <div style={{ fontSize: '20px', fontWeight: '800', color: '#15803d', marginTop: '4px' }}>+{formatCurrency(totalCashIn)}</div>
            <div style={{ fontSize: '11px', color: '#166534', marginTop: '2px' }}>
              নগদ বিক্রি: {formatCurrency(cashSales)} | বাকি বিক্রি: {formatCurrency(dueSales)}
            </div>
            <div style={{ fontSize: '11px', color: '#166534', marginTop: '2px' }}>
              বাকি আদায় (নগদ): {formatCurrency(cashDueCollected)}{digitalDueCollected > 0 ? ` | ডিজিটাল: ${formatCurrency(digitalDueCollected)}` : ''}
            </div>
          </div>

          <div style={{ background: '#fef2f2', padding: '16px', borderRadius: '12px', border: '1px solid #fecaca' }}>
            <span style={{ fontSize: '12px', color: '#b91c1c', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <MdArrowUpward size={16} /> ৩. নগদ রিটার্ন {isOwnerOrManager ? 'ও খরচ' : 'রিফান্ড'}
            </span>
            <div style={{ fontSize: '20px', fontWeight: '800', color: '#b91c1c', marginTop: '4px' }}>-{formatCurrency(totalCashOut)}</div>
            <div style={{ fontSize: '11px', color: '#991b1b', marginTop: '2px' }}>
              রিটার্ন ফেরত: {formatCurrency(cashRefunds)}{isOwnerOrManager ? ` | খরচ: ${formatCurrency(todayExpenses)}` : ''}
            </div>
          </div>

          <div style={{ background: '#ecfdf5', padding: '16px', borderRadius: '12px', border: '2px solid #10b981' }}>
            <span style={{ fontSize: '12px', color: '#047857', fontWeight: '800' }}>
              ৪. দিনশেষে বুঝিয়ে দেওয়ার ক্যাশ
            </span>
            <div style={{ fontSize: '22px', fontWeight: '900', color: '#047857', marginTop: '4px' }}>{formatCurrency(closingCash)}</div>
            {digitalCollected > 0 && (
              <div style={{ fontSize: '11px', color: '#065f46', marginTop: '2px', fontWeight: '700' }}>
                + ডিজিটাল (বিকাশ/নগদ/কার্ড): {formatCurrency(digitalCollected)}
              </div>
            )}
          </div>
        </div>

        {/* Salesman Shift Handover Action */}
        <div style={{
          marginTop: '16px',
          paddingTop: '14px',
          borderTop: '1px dashed #e2e8f0',
          display: 'flex',
          gap: '10px',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between'
        }}>
          <input
            type="text"
            value={handoverNote}
            onChange={(e) => setHandoverNote(e.target.value)}
            placeholder="ক্যাশ বুঝিয়ে দেওয়ার নোট (ঐচ্ছিক, যেমন: শিফট ক্লোজ)"
            style={{ flex: '1 1 240px', padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
          />
          <button
            onClick={handleSubmitHandover}
            disabled={submittingHandover}
            style={{
              padding: '9px 18px',
              borderRadius: '8px',
              border: 'none',
              background: '#059669',
              color: '#ffffff',
              fontWeight: '700',
              fontSize: '13px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <MdCheckCircle size={17} /> {submittingHandover ? 'জমা হচ্ছে...' : 'দিনশেষ ক্যাশ বুঝিয়ে দিন (Close Shift)'}
          </button>
        </div>
      </div>

      {/* Shift Handover History (Visible to Owner/Manager and own shifts to Salesman) */}
      <div style={{
        background: '#ffffff',
        borderRadius: '16px',
        border: '1px solid #e2e8f0',
        padding: '20px',
        marginBottom: isOwnerOrManager ? '24px' : '0',
        boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <h3 style={{ fontSize: '15px', fontWeight: '800', color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <MdPayments color="#059669" /> দিনশেষ ক্যাশ হ্যান্ডওভার রেকর্ড (Shift Handovers)
          </h3>
        </div>
        <div className="table-responsive">
          <table className="pos-table" style={{ width: '100%', fontSize: '13px' }}>
            <thead>
              <tr>
                <th>সময়</th>
                <th>কর্মী / সেলসম্যান</th>
                <th>শুরুর ক্যাশ</th>
                <th>নগদ / বাকি বিক্রি</th>
                <th>বাকি আদায়</th>
                <th>রিটার্ন + রিফান্ড</th>
                <th>জমাকৃত ক্যাশ</th>
                <th>স্ট্যাটাস</th>
              </tr>
            </thead>
            <tbody>
              {handovers
                .filter((h) => isOwnerOrManager || h.staffId === staffKey || h.staffName === staffDisplayName)
                .map((h) => (
                  <tr key={h.id}>
                    <td style={{ fontSize: '12px', color: '#64748b' }}>{formatDateTime(h.createdAt)}</td>
                    <td><b>{h.staffName}</b></td>
                    <td>{formatCurrency(h.openingCash || 0)}</td>
                    <td style={{ fontSize: '12px' }}>
                      <span style={{ color: '#059669', fontWeight: '700' }}>নগদ: {formatCurrency(h.cashSales || 0)}</span>
                      {Number(h.dueSales || 0) > 0 && (
                        <div style={{ color: '#d97706', fontWeight: '600' }}>বাকি: {formatCurrency(h.dueSales)}</div>
                      )}
                    </td>
                    <td style={{ color: '#2563eb', fontWeight: '700' }}>+{formatCurrency(h.totalDueCollected ?? h.cashDueCollected ?? 0)}</td>
                    <td style={{ color: '#dc2626' }}>-{formatCurrency(h.cashRefunds || 0)}</td>
                    <td style={{ fontWeight: '900', color: '#047857' }}>{formatCurrency(h.handoverCash || 0)}</td>
                    <td>
                      <span style={{
                        padding: '3px 8px',
                        borderRadius: '6px',
                        fontSize: '11px',
                        fontWeight: '700',
                        background: h.status === 'verified' ? '#ecfdf5' : '#fffbeb',
                        color: h.status === 'verified' ? '#047857' : '#b45309',
                        border: `1px solid ${h.status === 'verified' ? '#a7f3d0' : '#fde68a'}`
                      }}>
                        {h.status === 'verified' ? '✓ যাচাইকৃত' : '⏳ অপেক্ষমাণ'}
                      </span>
                    </td>
                  </tr>
                ))}
              {handovers.length === 0 && (
                <tr>
                  <td colSpan="8" style={{ textAlign: 'center', padding: '20px', color: '#94a3b8' }}>
                    এখনো কোনো শিফট হ্যান্ডওভার রেকর্ড নেই
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Owner/Manager ONLY: Account Transactions & Fund Transfer Audit History */}
      {isOwnerOrManager && (
        <div style={{
          background: '#ffffff',
          borderRadius: '16px',
          border: '1px solid #e2e8f0',
          padding: '20px',
          boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <MdHistory size={20} color="#2563eb" />
              <h3 style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a', margin: 0 }}>
                সাম্প্রতিক ফান্ড ট্রান্সফার ও Add Money লগ (Audit Trail)
              </h3>
            </div>
            <span style={{ fontSize: '12px', color: '#64748b' }}>সর্বশেষ {transactions.length} টি লেনদেন</span>
          </div>

          <div className="table-responsive">
            <table className="pos-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
                  <th style={{ padding: '10px' }}>তারিখ ও সময়</th>
                  <th style={{ padding: '10px' }}>ধরন (Type)</th>
                  <th style={{ padding: '10px' }}>অ্যাকাউন্ট বিবরণ</th>
                  <th style={{ padding: '10px' }}>টাকার পরিমাণ</th>
                  <th style={{ padding: '10px' }}>মন্তব্য / নোট</th>
                  <th style={{ padding: '10px' }}>অপারেটর</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => {
                  const isTransfer = tx.type === 'transfer';
                  const isAddMoney = tx.type === 'add_money';

                  return (
                    <tr key={tx.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '10px', color: '#64748b', fontSize: '12px', whiteSpace: 'nowrap' }}>
                        {formatDateTime(tx.createdAt || tx.timestamp)}
                      </td>
                      <td style={{ padding: '10px' }}>
                        <span style={{
                          padding: '3px 8px',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: '700',
                          background: isTransfer ? '#eff6ff' : isAddMoney ? '#ecfdf5' : '#f8fafc',
                          color: isTransfer ? '#2563eb' : isAddMoney ? '#059669' : '#475569',
                          border: `1px solid ${isTransfer ? '#bfdbfe' : isAddMoney ? '#a7f3d0' : '#e2e8f0'}`
                        }}>
                          {isTransfer ? '⇄ ট্রান্সফার' : isAddMoney ? '+ Add Money' : '⚙️ সমন্বয়'}
                        </span>
                      </td>
                      <td style={{ padding: '10px' }}>
                        {isTransfer ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: '700', color: '#0f172a' }}>
                            <span style={{ color: '#dc2626' }}>{ACCOUNT_KEYS[tx.fromAccount]?.shortName || tx.fromAccount}</span>
                            <span>➔</span>
                            <span style={{ color: '#059669' }}>{ACCOUNT_KEYS[tx.toAccount]?.shortName || tx.toAccount}</span>
                          </div>
                        ) : (
                          <div style={{ fontWeight: '700', color: '#0f172a' }}>
                            {ACCOUNT_KEYS[tx.account]?.nameBn || tx.account}
                            {tx.source && <span style={{ fontSize: '11px', color: '#64748b', display: 'block', fontWeight: 'normal' }}>উৎস: {tx.source}</span>}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                        <b style={{ fontSize: '14px', color: isTransfer ? '#2563eb' : isAddMoney ? '#059669' : '#0f172a' }}>
                          {formatCurrency(tx.amount || Math.abs(tx.difference || 0))}
                        </b>
                      </td>
                      <td style={{ padding: '10px', color: '#475569', fontSize: '12px' }}>
                        {tx.note || tx.reason || '—'}
                      </td>
                      <td style={{ padding: '10px', color: '#64748b', fontSize: '12px', whiteSpace: 'nowrap' }}>
                        {tx.operatorName || 'Admin'}
                      </td>
                    </tr>
                  );
                })}

                {transactions.length === 0 && (
                  <tr>
                    <td colSpan="6" style={{ textAlign: 'center', padding: '30px', color: '#94a3b8' }}>
                      এখনো কোনো ফান্ড ট্রান্সফার বা Add Money ট্রানজ্যাকশন রেকর্ড হয়নি
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default DailyCashRegister;
