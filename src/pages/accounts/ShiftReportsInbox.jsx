import React, { useState, useEffect } from 'react';
import {
  collection,
  onSnapshot,
  query,
  orderBy,
  limit,
  doc,
  updateDoc,
  getDocs,
  where,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';
import { db } from '../../firebase/config';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, formatDateTime } from '../../utils/formatters';
import { toast } from 'react-hot-toast';
import {
  MdInbox,
  MdCheckCircle,
  MdPrint,
  MdDownload,
  MdSearch,
  MdVerified,
  MdPendingActions,
  MdPerson
} from 'react-icons/md';

const ShiftReportsInbox = () => {
  const { userProfile } = useAuth();
  const shopId = userProfile?.shopId || 'main-shop';
  const reviewerName = userProfile?.name || userProfile?.email || 'Shop Admin';

  const [reports, setReports] = useState([]);
  const [shopInfo, setShopInfo] = useState({});
  const [filterStatus, setFilterStatus] = useState('all'); // 'all' | 'pending' | 'verified'
  const [selectedSalesman, setSelectedSalesman] = useState('all');
  const [selectedMonth, setSelectedMonth] = useState('all'); // 'all' (2 months) | 'current' | 'previous'
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedReport, setSelectedReport] = useState(null);
  const [verifyNote, setVerifyNote] = useState('');
  const [verifyingId, setVerifyingId] = useState(null);

  const now = new Date();
  const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevMonthPrefix = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;
  const retentionCutoffDate = `${prevMonthPrefix}-01`;

  useEffect(() => {
    if (!shopId) return;

    const unsubShop = onSnapshot(doc(db, 'shops', shopId), (snap) => {
      if (snap.exists()) setShopInfo(snap.data());
    }, () => {});

    const q = query(
      collection(db, 'shops', shopId, 'shift_handovers'),
      orderBy('createdAt', 'desc'),
      limit(250)
    );
    const unsubReports = onSnapshot(q, (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      setReports(list);
      if (list.length > 0 && !selectedReport) {
        setSelectedReport(list[0]);
      }
    }, (err) => {
      console.error('Shift reports listener error:', err);
    });

    // Auto-delete shift handovers older than 2 months (keep current + previous month; incentives remain untouched in sales/staff)
    (async () => {
      try {
        const oldQ = query(
          collection(db, 'shops', shopId, 'shift_handovers'),
          where('date', '<', retentionCutoffDate),
          limit(100)
        );
        const oldSnap = await getDocs(oldQ);
        if (!oldSnap.empty) {
          const batch = writeBatch(db);
          oldSnap.forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      } catch (e) {
        console.warn('Shift handover 2-month auto-cleanup skipped:', e);
      }
    })();

    return () => {
      unsubShop();
      unsubReports();
    };
  }, [shopId]);

  // Keep selectedReport in sync with live updates
  useEffect(() => {
    if (selectedReport) {
      const updated = reports.find((r) => r.id === selectedReport.id);
      if (updated) setSelectedReport(updated);
    }
  }, [reports]);

  const salesmanNames = Array.from(new Set(reports.map((r) => r.staffName).filter(Boolean)));
  const pendingCount = reports.filter((r) => (r.status || 'pending') !== 'verified').length;

  const filteredReports = reports.filter((r) => {
    const status = r.status || 'pending';
    if (filterStatus === 'pending' && status === 'verified') return false;
    if (filterStatus === 'verified' && status !== 'verified') return false;
    if (selectedSalesman !== 'all' && r.staffName !== selectedSalesman) return false;
    if (selectedMonth === 'current' && !(r.date || '').startsWith(currentMonthPrefix)) return false;
    if (selectedMonth === 'previous' && !(r.date || '').startsWith(prevMonthPrefix)) return false;
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      const nameMatch = (r.staffName || '').toLowerCase().includes(q);
      const dateMatch = (r.date || '').toLowerCase().includes(q);
      return nameMatch || dateMatch;
    }
    return true;
  });

  const summaryTotals = filteredReports.reduce(
    (acc, r) => ({
      cashSales: acc.cashSales + (Number(r.cashSales) || 0),
      dueSales: acc.dueSales + (Number(r.dueSales) || 0),
      dueCollected: acc.dueCollected + (Number(r.totalDueCollected ?? r.cashDueCollected) || 0),
      cashRefunds: acc.cashRefunds + (Number(r.cashRefunds) || 0),
      handoverCash: acc.handoverCash + (Number(r.handoverCash) || 0)
    }),
    { cashSales: 0, dueSales: 0, dueCollected: 0, cashRefunds: 0, handoverCash: 0 }
  );

  const handleVerifyReport = async (report) => {
    if (!window.confirm(`${report.staffName}-এর জমাকৃত ক্যাশ ${formatCurrency(report.handoverCash || 0)} বুঝে পেয়েছেন ও যাচাই করতে চান?`)) {
      return;
    }
    setVerifyingId(report.id);
    try {
      await updateDoc(doc(db, 'shops', shopId, 'shift_handovers', report.id), {
        status: 'verified',
        verifiedBy: reviewerName,
        verifiedNote: verifyNote.trim(),
        verifiedAt: serverTimestamp()
      });
      toast.success('শিফট রিপোর্ট যাচাই ও গ্রহণ করা হয়েছে!');
      setVerifyNote('');
    } catch (err) {
      console.error('Verify error:', err);
      toast.error('যাচাই করতে সমস্যা হয়েছে');
    } finally {
      setVerifyingId(null);
    }
  };

  const handlePrintReport = (r) => {
    const win = window.open('', '_blank', 'width=820,height=900');
    if (!win) {
      toast.error('পপআপ ব্লক করা আছে! অনুগ্রহ করে পপআপ Allow করুন।');
      return;
    }
    const shopName = shopInfo.shopName || shopInfo.name || userProfile?.shopName || 'Mahin POS Store';
    const shopPhone = shopInfo.phone || '';
    const shopAddress = shopInfo.address || '';
    const logoHtml = shopInfo.logoUrl
      ? `<img src="${shopInfo.logoUrl}" alt="Logo" style="height:52px;object-fit:contain;margin-bottom:6px;" />`
      : '';

    const dueCollectedTotal = r.totalDueCollected ?? r.cashDueCollected ?? 0;
    const totalSales = r.totalSalesAmount ?? ((r.cashSales || 0) + (r.dueSales || 0) + (r.digitalSales || 0));

    win.document.write(`
      <!DOCTYPE html>
      <html lang="bn">
      <head>
        <meta charset="UTF-8" />
        <title>Shift Report - ${r.staffName} (${r.date || ''})</title>
        <style>
          body { font-family: 'Segoe UI', Tahoma, sans-serif; padding: 28px; color: #0f172a; max-width: 720px; margin: auto; }
          .header { text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 18px; }
          .header h2 { margin: 4px 0; font-size: 22px; }
          .header p { margin: 2px 0; font-size: 12px; color: #475569; }
          .badge { display: inline-block; padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: 700; margin-top: 6px; }
          .badge-verified { background: #ecfdf5; color: #047857; border: 1px solid #10b981; }
          .badge-pending { background: #fffbeb; color: #b45309; border: 1px solid #f59e0b; }
          .meta { display: flex; justify-content: space-between; font-size: 13px; background: #f8fafc; padding: 12px 14px; border-radius: 8px; border: 1px solid #e2e8f0; margin-bottom: 18px; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 14px; }
          th, td { padding: 10px 12px; border: 1px solid #cbd5e1; text-align: left; }
          th { background: #f1f5f9; font-weight: 700; }
          .amount { text-align: right; font-weight: 700; }
          .highlight { background: #ecfdf5; font-size: 16px; font-weight: 900; color: #047857; }
          .note-box { background: #f8fafc; border: 1px dashed #94a3b8; padding: 10px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 28px; }
          .signatures { display: flex; justify-content: space-between; margin-top: 56px; font-size: 13px; }
          .sig-line { width: 200px; border-top: 1.5px solid #334155; text-align: center; padding-top: 6px; font-weight: 700; }
          @media print { body { padding: 10px; } }
        </style>
      </head>
      <body>
        <div class="header">
          ${logoHtml}
          <h2>${shopName}</h2>
          ${shopAddress ? `<p>${shopAddress}</p>` : ''}
          ${shopPhone ? `<p>মোবাইল: ${shopPhone}</p>` : ''}
          <h3 style="margin:10px 0 4px;">ডিউটি শেষের ক্যাশ ও সেলস হ্যান্ডওভার রিপোর্ট</h3>
          <span class="badge ${r.status === 'verified' ? 'badge-verified' : 'badge-pending'}">
            ${r.status === 'verified' ? `✓ যাচাইকৃত (${r.verifiedBy || 'Admin'})` : '⏳ যাচাই অপেক্ষমাণ'}
          </span>
        </div>

        <div class="meta">
          <div>
            <div><strong>সেলসম্যান / কর্মী:</strong> ${r.staffName || '—'}</div>
            <div><strong>রোল:</strong> ${r.role || 'salesman'}</div>
          </div>
          <div style="text-align:right;">
            <div><strong>তারিখ:</strong> ${r.date || '—'}</div>
            <div><strong>জমার সময়:</strong> ${formatDateTime(r.createdAt)}</div>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>বিবরণ</th>
              <th style="text-align:right;">পরিমাণ (টাকা)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>১. ডিউটি শুরুর ক্যাশ (Opening Cash)</td>
              <td class="amount">${formatCurrency(r.openingCash || 0)}</td>
            </tr>
            <tr>
              <td>২. নগদ বিক্রি (Cash Sales — ${r.salesCount || 0} টি ইনভয়েস)</td>
              <td class="amount" style="color:#059669;">+${formatCurrency(r.cashSales || 0)}</td>
            </tr>
            <tr>
              <td>৩. বাকি বিক্রি (Due / Credit Sales)</td>
              <td class="amount" style="color:#d97706;">${formatCurrency(r.dueSales || 0)}</td>
            </tr>
            <tr>
              <td>৪. ডিজিটাল বিক্রি (bKash / Nagad / Card / Bank)</td>
              <td class="amount" style="color:#2563eb;">${formatCurrency(r.digitalSales || 0)}</td>
            </tr>
            <tr>
              <td><strong>মোট বিক্রি (Total Sales)</strong></td>
              <td class="amount">${formatCurrency(totalSales)}</td>
            </tr>
            <tr>
              <td>৫. কাস্টমার বাকি আদায় (নগদ: ${formatCurrency(r.cashDueCollected || 0)} | ডিজিটাল: ${formatCurrency(r.digitalDueCollected || 0)})</td>
              <td class="amount" style="color:#059669;">+${formatCurrency(dueCollectedTotal)}</td>
            </tr>
            <tr>
              <td>৬. পণ্য রিটার্ন ও রিফান্ড (${r.returnCount || 0} টি রিটার্ন | নগদ ফেরত)</td>
              <td class="amount" style="color:#dc2626;">-${formatCurrency(r.cashRefunds || 0)}</td>
            </tr>
            <tr class="highlight">
              <td>৭. মোট জমাকৃত নগদ ক্যাশ (Total Cash Handed Over)</td>
              <td class="amount">${formatCurrency(r.handoverCash || 0)}</td>
            </tr>
          </tbody>
        </table>

        <div class="note-box">
          <div><strong>সেলসম্যানের নোট:</strong> ${r.note || 'কোনো নোট নেই'}</div>
          ${r.verifiedNote ? `<div style="margin-top:6px;"><strong>এডমিন/ম্যানেজার মন্তব্য:</strong> ${r.verifiedNote}</div>` : ''}
        </div>

        <div class="signatures">
          <div class="sig-line">সেলসম্যানের স্বাক্ষর<br/><span style="font-weight:normal;font-size:11px;">${r.staffName || ''}</span></div>
          <div class="sig-line">Shop Admin / Manager স্বাক্ষর<br/><span style="font-weight:normal;font-size:11px;">${r.verifiedBy || ''}</span></div>
        </div>

        <script>
          window.onload = function() { window.print(); };
        </script>
      </body>
      </html>
    `);
    win.document.close();
  };

  const handleDownloadCSV = (items) => {
    const headers = [
      'Date',
      'Submitted At',
      'Salesman',
      'Role',
      'Opening Cash',
      'Cash Sales',
      'Due Sales',
      'Digital Sales',
      'Total Sales',
      'Invoices',
      'Cash Due Collected',
      'Digital Due Collected',
      'Total Due Collected',
      'Return Count',
      'Cash Refunds',
      'Handover Cash',
      'Status',
      'Verified By',
      'Note'
    ];
    const rows = items.map((r) => [
      r.date || '',
      formatDateTime(r.createdAt),
      `"${(r.staffName || '').replace(/"/g, '""')}"`,
      r.role || '',
      r.openingCash || 0,
      r.cashSales || 0,
      r.dueSales || 0,
      r.digitalSales || 0,
      r.totalSalesAmount ?? ((r.cashSales || 0) + (r.dueSales || 0) + (r.digitalSales || 0)),
      r.salesCount || 0,
      r.cashDueCollected || 0,
      r.digitalDueCollected || 0,
      r.totalDueCollected ?? r.cashDueCollected ?? 0,
      r.returnCount || 0,
      r.cashRefunds || 0,
      r.handoverCash || 0,
      r.status === 'verified' ? 'Verified' : 'Pending',
      `"${(r.verifiedBy || '').replace(/"/g, '""')}"`,
      `"${(r.note || '').replace(/"/g, '""')}"`
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const staffTag = selectedSalesman !== 'all' ? `_${selectedSalesman.replace(/\s+/g, '_')}` : '';
    const monthTag = selectedMonth === 'current' ? `_${currentMonthPrefix}` : selectedMonth === 'previous' ? `_${prevMonthPrefix}` : '';
    link.download = `Shift_Reports${staffTag}${monthTag}_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success('রিপোর্ট CSV হিসেবে সেভ করা হয়েছে!');
  };

  return (
    <div style={{ paddingTop: '4px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
        <div>
          <h1 style={{ fontSize: '23px', fontWeight: '800', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
            <MdInbox color="#2563eb" /> শিফট রিপোর্ট ইনবক্স (Shift Handover Inbox)
          </h1>
          <p style={{ fontSize: '13px', color: '#64748b', margin: '4px 0 0' }}>
            প্রতি সেলসম্যানের চলতি + গত মাসের (২ মাসের) রিপোর্ট সংরক্ষিত থাকে; আগেরগুলো অটো ডিলিট হয় (ইনসেন্টিভ হিসাব ড্যাশবোর্ডে অক্ষুণ্ণ থাকবে)
          </p>
        </div>
        <button
          onClick={() => handleDownloadCSV(filteredReports)}
          disabled={filteredReports.length === 0}
          style={{
            padding: '10px 16px',
            borderRadius: '10px',
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            color: '#0f172a',
            fontWeight: '700',
            fontSize: '13px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}
        >
          <MdDownload size={18} color="#059669" />
          {selectedSalesman !== 'all' ? `${selectedSalesman}-এর রিপোর্ট সেভ (CSV)` : 'সেলসম্যান/সকল রিপোর্ট সেভ (CSV)'}
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '10px',
        marginBottom: '14px',
        background: '#ffffff',
        padding: '12px 16px',
        borderRadius: '14px',
        border: '1px solid #e2e8f0'
      }}>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {[
            { key: 'all', label: `সকল (${reports.length})` },
            { key: 'pending', label: `অপেক্ষমাণ (${pendingCount})`, highlight: pendingCount > 0 },
            { key: 'verified', label: `যাচাইকৃত (${reports.length - pendingCount})` }
          ].map((tab) => (
            <button
              key={tab.key}
              onClick={() => setFilterStatus(tab.key)}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                border: filterStatus === tab.key ? 'none' : '1px solid #e2e8f0',
                background: filterStatus === tab.key ? '#2563eb' : tab.highlight ? '#fef2f2' : '#f8fafc',
                color: filterStatus === tab.key ? '#ffffff' : tab.highlight ? '#dc2626' : '#334155',
                fontWeight: '700',
                fontSize: '12px',
                cursor: 'pointer'
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            value={selectedSalesman}
            onChange={(e) => setSelectedSalesman(e.target.value)}
            style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', fontWeight: '700', background: '#fff' }}
          >
            <option value="all">সকল সেলসম্যান</option>
            {salesmanNames.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>

          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', fontWeight: '700', background: '#fff' }}
          >
            <option value="all">২ মাস (চলতি + গত মাস)</option>
            <option value="current">চলতি মাস ({currentMonthPrefix})</option>
            <option value="previous">গত মাস ({prevMonthPrefix})</option>
          </select>

          <div style={{ position: 'relative', minWidth: '180px' }}>
            <MdSearch size={17} style={{ position: 'absolute', left: '9px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="নাম বা তারিখ..."
              style={{
                width: '100%',
                padding: '7px 10px 7px 30px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '12px',
                outline: 'none'
              }}
            />
          </div>
        </div>
      </div>

      {/* Salesman / Period Summary Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', marginBottom: '16px' }}>
        <div style={{ background: '#f8fafc', padding: '10px 14px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '700' }}>মোট শিফট</div>
          <div style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a' }}>{filteredReports.length} টি</div>
        </div>
        <div style={{ background: '#f0fdf4', padding: '10px 14px', borderRadius: '10px', border: '1px solid #bbf7d0' }}>
          <div style={{ fontSize: '11px', color: '#15803d', fontWeight: '700' }}>মোট নগদ বিক্রি</div>
          <div style={{ fontSize: '16px', fontWeight: '800', color: '#15803d' }}>{formatCurrency(summaryTotals.cashSales)}</div>
        </div>
        <div style={{ background: '#fffbeb', padding: '10px 14px', borderRadius: '10px', border: '1px solid #fde68a' }}>
          <div style={{ fontSize: '11px', color: '#b45309', fontWeight: '700' }}>মোট বাকি বিক্রি</div>
          <div style={{ fontSize: '16px', fontWeight: '800', color: '#b45309' }}>{formatCurrency(summaryTotals.dueSales)}</div>
        </div>
        <div style={{ background: '#eff6ff', padding: '10px 14px', borderRadius: '10px', border: '1px solid #bfdbfe' }}>
          <div style={{ fontSize: '11px', color: '#1d4ed8', fontWeight: '700' }}>মোট বাকি আদায়</div>
          <div style={{ fontSize: '16px', fontWeight: '800', color: '#1d4ed8' }}>{formatCurrency(summaryTotals.dueCollected)}</div>
        </div>
        <div style={{ background: '#ecfdf5', padding: '10px 14px', borderRadius: '10px', border: '1px solid #6ee7b7' }}>
          <div style={{ fontSize: '11px', color: '#047857', fontWeight: '800' }}>মোট জমাকৃত ক্যাশ</div>
          <div style={{ fontSize: '17px', fontWeight: '900', color: '#047857' }}>{formatCurrency(summaryTotals.handoverCash)}</div>
        </div>
      </div>

      {/* Inbox Split Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '18px', alignItems: 'start' }}>
        {/* Left: Inbox List */}
        <div style={{
          background: '#ffffff',
          borderRadius: '16px',
          border: '1px solid #e2e8f0',
          overflow: 'hidden'
        }}>
          <div style={{ padding: '14px 16px', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', fontWeight: '800', fontSize: '14px', color: '#0f172a' }}>
            আগত শিফট রিপোর্ট ({filteredReports.length})
          </div>
          <div style={{ maxHeight: '620px', overflowY: 'auto' }}>
            {filteredReports.map((r) => {
              const isSelected = selectedReport?.id === r.id;
              const isVerified = r.status === 'verified';
              return (
                <div
                  key={r.id}
                  onClick={() => setSelectedReport(r)}
                  style={{
                    padding: '14px 16px',
                    borderBottom: '1px solid #f1f5f9',
                    cursor: 'pointer',
                    background: isSelected ? '#eff6ff' : '#ffffff',
                    borderLeft: isSelected ? '4px solid #2563eb' : '4px solid transparent',
                    transition: 'background 0.15s'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <span style={{ fontWeight: '800', fontSize: '14px', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <MdPerson size={16} color="#2563eb" /> {r.staffName || 'Salesman'}
                    </span>
                    <span style={{
                      padding: '2px 8px',
                      borderRadius: '6px',
                      fontSize: '11px',
                      fontWeight: '700',
                      background: isVerified ? '#ecfdf5' : '#fffbeb',
                      color: isVerified ? '#047857' : '#b45309'
                    }}>
                      {isVerified ? '✓ যাচাইকৃত' : '⏳ অপেক্ষমাণ'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#64748b' }}>
                    <span>{formatDateTime(r.createdAt)}</span>
                    <strong style={{ color: '#047857', fontSize: '13px' }}>জমা: {formatCurrency(r.handoverCash || 0)}</strong>
                  </div>
                </div>
              );
            })}
            {filteredReports.length === 0 && (
              <div style={{ padding: '40px 20px', textAlign: 'center', color: '#94a3b8', fontSize: '14px' }}>
                কোনো শিফট রিপোর্ট পাওয়া যায়নি
              </div>
            )}
          </div>
        </div>

        {/* Right: Report Detail + Verify + Print/Save */}
        <div style={{
          background: '#ffffff',
          borderRadius: '16px',
          border: '1px solid #e2e8f0',
          padding: '20px'
        }}>
          {selectedReport ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px', paddingBottom: '14px', borderBottom: '1px solid #e2e8f0', marginBottom: '16px' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '800', color: '#0f172a' }}>
                    {selectedReport.staffName} — ডিউটি রিপোর্ট
                  </h2>
                  <span style={{ fontSize: '12px', color: '#64748b' }}>
                    তারিখ: {selectedReport.date || '—'} | জমার সময়: {formatDateTime(selectedReport.createdAt)}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={() => handlePrintReport(selectedReport)}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '8px',
                      border: 'none',
                      background: '#0f172a',
                      color: '#ffffff',
                      fontWeight: '700',
                      fontSize: '12px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                  >
                    <MdPrint size={16} /> প্রিন্ট / PDF সেভ
                  </button>
                  <button
                    onClick={() => handleDownloadCSV([selectedReport])}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      background: '#f8fafc',
                      color: '#0f172a',
                      fontWeight: '700',
                      fontSize: '12px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                  >
                    <MdDownload size={16} /> CSV
                  </button>
                </div>
              </div>

              {/* Breakdown Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px', marginBottom: '16px' }}>
                <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '700' }}>শুরুর ক্যাশ (Opening)</div>
                  <div style={{ fontSize: '17px', fontWeight: '800', color: '#0f172a', marginTop: '2px' }}>{formatCurrency(selectedReport.openingCash || 0)}</div>
                </div>
                <div style={{ background: '#f0fdf4', padding: '12px', borderRadius: '10px', border: '1px solid #bbf7d0' }}>
                  <div style={{ fontSize: '11px', color: '#15803d', fontWeight: '700' }}>নগদ বিক্রি ({selectedReport.salesCount || 0} ইনভয়েস)</div>
                  <div style={{ fontSize: '17px', fontWeight: '800', color: '#15803d', marginTop: '2px' }}>{formatCurrency(selectedReport.cashSales || 0)}</div>
                </div>
                <div style={{ background: '#fffbeb', padding: '12px', borderRadius: '10px', border: '1px solid #fde68a' }}>
                  <div style={{ fontSize: '11px', color: '#b45309', fontWeight: '700' }}>বাকি বিক্রি (Due Sales)</div>
                  <div style={{ fontSize: '17px', fontWeight: '800', color: '#b45309', marginTop: '2px' }}>{formatCurrency(selectedReport.dueSales || 0)}</div>
                </div>
                <div style={{ background: '#eff6ff', padding: '12px', borderRadius: '10px', border: '1px solid #bfdbfe' }}>
                  <div style={{ fontSize: '11px', color: '#1d4ed8', fontWeight: '700' }}>বাকি আদায় (Due Collected)</div>
                  <div style={{ fontSize: '17px', fontWeight: '800', color: '#1d4ed8', marginTop: '2px' }}>
                    {formatCurrency(selectedReport.totalDueCollected ?? selectedReport.cashDueCollected ?? 0)}
                  </div>
                </div>
                <div style={{ background: '#fef2f2', padding: '12px', borderRadius: '10px', border: '1px solid #fecaca' }}>
                  <div style={{ fontSize: '11px', color: '#b91c1c', fontWeight: '700' }}>রিটার্ন + রিফান্ড ({selectedReport.returnCount || 0} টি)</div>
                  <div style={{ fontSize: '17px', fontWeight: '800', color: '#b91c1c', marginTop: '2px' }}>-{formatCurrency(selectedReport.cashRefunds || 0)}</div>
                </div>
                <div style={{ background: '#ecfdf5', padding: '12px', borderRadius: '10px', border: '2px solid #10b981' }}>
                  <div style={{ fontSize: '11px', color: '#047857', fontWeight: '800' }}>মোট জমাকৃত নগদ ক্যাশ</div>
                  <div style={{ fontSize: '19px', fontWeight: '900', color: '#047857', marginTop: '2px' }}>{formatCurrency(selectedReport.handoverCash || 0)}</div>
                </div>
              </div>

              {(selectedReport.digitalSales > 0 || selectedReport.digitalCollected > 0) && (
                <div style={{ fontSize: '12px', color: '#1e40af', background: '#eff6ff', padding: '10px 12px', borderRadius: '8px', marginBottom: '14px', fontWeight: '700' }}>
                  ডিজিটাল কালেকশন (বিকাশ/নগদ/কার্ড/ব্যাংক): {formatCurrency(selectedReport.digitalCollected || selectedReport.digitalSales || 0)}
                </div>
              )}

              {selectedReport.note && (
                <div style={{ fontSize: '13px', color: '#334155', background: '#f8fafc', padding: '10px 12px', borderRadius: '8px', border: '1px dashed #cbd5e1', marginBottom: '16px' }}>
                  <strong>সেলসম্যানের নোট:</strong> {selectedReport.note}
                </div>
              )}

              {/* Verification Section */}
              {selectedReport.status === 'verified' ? (
                <div style={{
                  background: '#ecfdf5',
                  border: '1px solid #a7f3d0',
                  borderRadius: '12px',
                  padding: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  color: '#047857'
                }}>
                  <MdVerified size={24} />
                  <div style={{ fontSize: '13px' }}>
                    <strong>যাচাইকৃত ও গৃহীত</strong> — যাচাই করেছেন: <b>{selectedReport.verifiedBy || 'Admin'}</b>
                    {selectedReport.verifiedAt && ` (${formatDateTime(selectedReport.verifiedAt)})`}
                    {selectedReport.verifiedNote && <div style={{ marginTop: '3px' }}>মন্তব্য: {selectedReport.verifiedNote}</div>}
                  </div>
                </div>
              ) : (
                <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px', padding: '14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#b45309', fontWeight: '800', fontSize: '13px', marginBottom: '10px' }}>
                    <MdPendingActions size={18} /> টাকা বুঝে নিয়ে রিপোর্টটি যাচাই (Verify) করুন
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      value={verifyNote}
                      onChange={(e) => setVerifyNote(e.target.value)}
                      placeholder="ম্যানেজার/অ্যাডমিন মন্তব্য (ঐচ্ছিক)..."
                      style={{ flex: '1 1 200px', padding: '8px 12px', borderRadius: '8px', border: '1px solid #fcd34d', fontSize: '13px', background: '#ffffff' }}
                    />
                    <button
                      onClick={() => handleVerifyReport(selectedReport)}
                      disabled={verifyingId === selectedReport.id}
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
                      <MdCheckCircle size={17} /> {verifyingId === selectedReport.id ? 'যাচাই হচ্ছে...' : 'ক্যাশ বুঝে নিয়ে যাচাই করুন'}
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div style={{ padding: '48px 20px', textAlign: 'center', color: '#94a3b8' }}>
              বাম পাশ থেকে যেকোনো একটি শিফট রিপোর্ট সিলেক্ট করুন
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ShiftReportsInbox;
