import React, { useState, useEffect, lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  collection,
  query,
  orderBy,
  limit,
  onSnapshot,
  doc,
  getDoc,
  getDocs,
  writeBatch,
  increment,
  serverTimestamp,
  where
} from 'firebase/firestore';
import { db } from '../../firebase/config';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, formatDateTime } from '../../utils/formatters';
import { creditAccountFromSale } from '../../utils/financialAccountsManager';
import { ensureProductBatches, depleteBatchesFIFO } from '../../utils/fifoInventoryManager';
import { recordCustomerTransaction } from '../../utils/ledgerManager';
import { sendShopSMS } from '../../utils/smsHelper';
import QuickAddCustomerModal from '../../components/QuickAddCustomerModal';
import InvoiceViewModal from '../invoices/InvoiceViewModal';
const DailyCashRegister = lazy(() => import('../accounts/DailyCashRegister'));
const SalesList = lazy(() => import('../invoices/SalesList'));
import { toast } from 'react-hot-toast';
import {
  MdHome,
  MdPointOfSale,
  MdReceipt,
  MdPeople,
  MdSearch,
  MdAdd,
  MdRemove,
  MdDelete,
  MdShoppingCart,
  MdStars,
  MdTrendingUp,
  MdLogout,
  MdDesktopWindows,
  MdGetApp,
  MdClose,
  MdPersonAdd,
  MdPayment,
  MdCheckCircle,
  MdAssignmentReturn,
  MdPayments
} from 'react-icons/md';

const SalesmanPWA = () => {
  const navigate = useNavigate();
  const { userProfile, currentUser, logout } = useAuth();
  const shopId = userProfile?.shopId || 'main-shop';

  const [activeTab, setActiveTab] = useState('pos'); // 'home' | 'pos' | 'sales' | 'customers'
  const [shopConfig, setShopConfig] = useState(null);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState(['All']);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [customers, setCustomers] = useState([]);
  const [sales, setSales] = useState([]);
  const [staffList, setStaffList] = useState([]);

  // Cart & Checkout
  const [cart, setCart] = useState([]);
  const [pricingTier, setPricingTier] = useState('retail');
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [customerSearch, setCustomerSearch] = useState('');
  const [checkoutCustomerSearch, setCheckoutCustomerSearch] = useState('');
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isAddCustomerOpen, setIsAddCustomerOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [paidAmount, setPaidAmount] = useState('');
  const [discountVal, setDiscountVal] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createdInvoice, setCreatedInvoice] = useState(null);

  // Customer Due Collect
  const [dueCollectCust, setDueCollectCust] = useState(null);
  const [dueCollectAmount, setDueCollectAmount] = useState('');
  const [dueCollectMethod, setDueCollectMethod] = useState('Cash');
  const [collectingDue, setCollectingDue] = useState(false);

  // PWA Install Prompt
  const [canInstall, setCanInstall] = useState(Boolean(window.__deferredInstallPrompt));

  useEffect(() => {
    const handler = () => setCanInstall(true);
    window.addEventListener('pwa-install-available', handler);
    return () => window.removeEventListener('pwa-install-available', handler);
  }, []);

  const handleInstallPWA = async () => {
    const promptEvent = window.__deferredInstallPrompt;
    if (!promptEvent) {
      toast('ব্রাউজার মেনু থেকে "Add to Home Screen / Install App" নির্বাচন করুন', { icon: '📲' });
      return;
    }
    promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      window.__deferredInstallPrompt = null;
      setCanInstall(false);
      toast.success('অ্যাপ ইনস্টল শুরু হয়েছে!');
    }
  };

  useEffect(() => {
    if (!shopId) return;

    const unsubShop = onSnapshot(doc(db, 'shops', shopId), (snap) => {
      if (snap.exists()) setShopConfig(snap.data());
    });

    const unsubProd = onSnapshot(collection(db, 'shops', shopId, 'products'), (snap) => {
      const list = [];
      const cats = new Set(['All']);
      snap.forEach((d) => {
        const data = { id: d.id, ...d.data() };
        list.push(data);
        if (data.category) cats.add(data.category);
      });
      setProducts(list);
      setCategories(Array.from(cats));
    });

    const unsubCust = onSnapshot(collection(db, 'shops', shopId, 'customers'), (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      setCustomers(list);
    });

    const qSales = query(collection(db, 'shops', shopId, 'sales'), orderBy('createdAt', 'desc'), limit(150));
    const unsubSales = onSnapshot(qSales, (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      setSales(list);
    });

    const unsubStaff = onSnapshot(collection(db, 'shops', shopId, 'staff'), (snap) => {
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      setStaffList(list);
    });

    return () => {
      unsubShop();
      unsubProd();
      unsubCust();
      unsubSales();
      unsubStaff();
    };
  }, [shopId]);

  const shopName = shopConfig?.shopName || userProfile?.shopName || 'Mahin Shop';
  const shopLogo = shopConfig?.logoUrl || '';
  const salesmanName = userProfile?.name || userProfile?.email || 'Salesman';

  // Salesman's own profile & incentive stats
  const loggedInStaff = staffList.find(
    (s) =>
      (s.phone && userProfile?.phone && s.phone === userProfile.phone) ||
      s.id === userProfile?.staffId ||
      s.id === currentUser?.uid ||
      (s.name && userProfile?.name && s.name.toLowerCase() === userProfile.name.toLowerCase())
  );

  const myCommissionType = loggedInStaff?.commissionType || 'none';
  const myCommissionRate = Number(loggedInStaff?.commissionRate) || 0;
  const myMonthlyTarget = Number(loggedInStaff?.monthlySalesTarget) || 0;

  const isMySale = (s) => {
    if (userProfile?.role === 'shop_admin' || userProfile?.role === 'super_admin' || userProfile?.isImpersonating) {
      return true;
    }
    const matchId = loggedInStaff && (s.salesmanId === loggedInStaff.id || s.cashierId === loggedInStaff.id);
    const matchStaffId = userProfile?.staffId && (s.salesmanId === userProfile.staffId || s.cashierId === userProfile.staffId);
    const matchPhone = userProfile?.phone && s.salesmanPhone === userProfile.phone;
    const matchName = userProfile?.name && (s.salesmanName === userProfile.name || s.cashierName === userProfile.name);
    return matchId || matchStaffId || matchPhone || matchName;
  };

  const now = new Date();
  const todayStr = now.toDateString();
  const mySales = sales.filter(isMySale);
  const myTodaySales = mySales.filter((s) => {
    const d = s.createdAt?.toDate ? s.createdAt.toDate() : new Date(s.createdAt);
    return d.toDateString() === todayStr;
  });
  const myMonthSales = mySales.filter((s) => {
    const d = s.createdAt?.toDate ? s.createdAt.toDate() : new Date(s.createdAt);
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  });

  const myTodayRevenue = myTodaySales.reduce((a, s) => a + (Number(s.grandTotal) || 0) - (Number(s.totalRefundAmount) || 0), 0);
  const myMonthRevenue = myMonthSales.reduce((a, s) => a + (Number(s.grandTotal) || 0) - (Number(s.totalRefundAmount) || 0), 0);

  const calcIncentive = (rev, count) => {
    if (myCommissionType === 'percentage') return Math.round((rev * myCommissionRate) / 100);
    if (myCommissionType === 'fixed_per_sale') return count * myCommissionRate;
    return 0;
  };
  const myTodayIncentive = calcIncentive(myTodayRevenue, myTodaySales.length);
  const myMonthIncentive = calcIncentive(myMonthRevenue, myMonthSales.length);
  const targetProgress = myMonthlyTarget > 0 ? Math.min(100, Math.round((myMonthRevenue / myMonthlyTarget) * 100)) : 0;

  // POS Helpers
  const getTierPrice = (product, tier = pricingTier) => {
    if (tier === 'dealer' && Number(product.dealerPrice) > 0) return Number(product.dealerPrice);
    if ((tier === 'wholesale' || tier === 'dealer') && Number(product.wholesalePrice) > 0) return Number(product.wholesalePrice);
    return Number(product.sellingPrice) || Number(product.price) || 0;
  };

  const addToCart = (product) => {
    const stock = Number(product.stock) || 0;
    if (stock <= 0) {
      toast.error('স্টক শেষ!');
      return;
    }
    const existingIdx = cart.findIndex((c) => c.productId === product.id);
    if (existingIdx > -1) {
      if (cart[existingIdx].quantity + 1 > stock) {
        toast.error(`সর্বোচ্চ ${stock} টি স্টকে আছে`);
        return;
      }
      const next = [...cart];
      next[existingIdx].quantity += 1;
      next[existingIdx].total = Math.round(next[existingIdx].price * next[existingIdx].quantity * 100) / 100;
      setCart(next);
    } else {
      const price = getTierPrice(product);
      setCart([
        ...cart,
        {
          productId: product.id,
          name: product.name,
          nameBn: product.nameBn || '',
          barcode: product.barcode || '',
          unit: product.unit || 'টি',
          isLoose: Boolean(product.isLoose),
          costPrice: Number(product.costPrice) || 0,
          sellingPrice: Number(product.sellingPrice) || Number(product.price) || 0,
          wholesalePrice: Number(product.wholesalePrice) || 0,
          dealerPrice: Number(product.dealerPrice) || 0,
          price,
          discount: 0,
          quantity: 1,
          total: price,
          stock
        }
      ]);
    }
    toast.success(`${product.name} কার্টে যুক্ত হয়েছে`, { duration: 1000 });
  };

  const updateCartQty = (idx, delta) => {
    const next = [...cart];
    const newQty = Math.round((next[idx].quantity + delta) * 1000) / 1000;
    if (newQty <= 0) {
      next.splice(idx, 1);
      setCart(next);
      return;
    }
    if (newQty > next[idx].stock) {
      toast.error(`স্টকে মাত্র ${next[idx].stock} আছে`);
      return;
    }
    next[idx].quantity = newQty;
    next[idx].total = Math.round(next[idx].price * newQty * 100) / 100;
    setCart(next);
  };

  const subtotal = cart.reduce((sum, i) => sum + i.total, 0);
  const grandTotal = Math.max(0, Math.round((subtotal - (Number(discountVal) || 0)) * 100) / 100);
  const isRetailSale = pricingTier === 'retail';
  const pointsEarnRate = Number(shopConfig?.pointsEarnRate) || 100;
  const pointsEarned = selectedCustomer?.id && isRetailSale ? Math.floor(grandTotal / pointsEarnRate) : 0;
  const numericPaid = paidAmount === '' ? grandTotal : Math.max(0, Number(paidAmount) || 0);
  const actualPaid = paymentMethod === 'Due' ? 0 : Math.min(grandTotal, numericPaid);
  const actualDue = paymentMethod === 'Due' ? grandTotal : Math.max(0, Math.round((grandTotal - actualPaid) * 100) / 100);

  const handleCheckout = async () => {
    if (cart.length === 0) return;
    if (actualDue > 0 && !selectedCustomer) {
      toast.error('বাকিতে বিক্রয়ের জন্য কাস্টমার নির্বাচন করুন');
      return;
    }

    setIsSubmitting(true);
    try {
      const n = new Date();
      const pad = (x) => String(x).padStart(2, '0');
      const invoiceNo = `${String(n.getFullYear()).slice(-2)}${pad(n.getMonth() + 1)}${pad(n.getDate())}${pad(n.getHours())}${pad(n.getMinutes())}${pad(n.getSeconds())}`;

      // Parallel product fetch for exact FIFO depletion
      const productSnaps = await Promise.all(
        cart.map((item) => getDoc(doc(db, 'shops', shopId, 'products', item.productId)).catch(() => null))
      );

      const finalizedItems = [];
      const productBatchUpdates = [];

      cart.forEach((item, idx) => {
        let effectiveCost = Number(item.costPrice) || 0;
        let cogs = effectiveCost * (Number(item.quantity) || 0);
        let allocations = [];
        let updatedBatches = null;

        const pDocRef = doc(db, 'shops', shopId, 'products', item.productId);
        const pSnap = productSnaps[idx];
        if (pSnap && pSnap.exists()) {
          const pData = pSnap.data();
          const existingBatches = ensureProductBatches(pData);
          const depletion = depleteBatchesFIFO(existingBatches, item.quantity, effectiveCost || Number(pData.costPrice) || 0);
          effectiveCost = depletion.unitCost;
          cogs = depletion.totalCost;
          allocations = depletion.allocations;
          updatedBatches = depletion.updatedBatches;
        }

        productBatchUpdates.push({ ref: pDocRef, qty: item.quantity, batches: updatedBatches });
        finalizedItems.push({ ...item, costPrice: effectiveCost, cogs, batchAllocations: allocations });
      });

      const saleData = {
        invoiceNo,
        shopId,
        items: finalizedItems,
        subtotal,
        discountAmount: Number(discountVal) || 0,
        pricingTier,
        customerType: selectedCustomer?.customerType || pricingTier,
        defaultInvoiceFormat: 'pos',
        taxAmount: 0,
        grandTotal,
        paymentMethod,
        paidAmount: actualPaid,
        changeReturn: paymentMethod === 'Due' ? 0 : Math.max(0, numericPaid - grandTotal),
        dueAmount: actualDue,
        paymentNote: 'Mobile PWA Sale',
        customerId: selectedCustomer?.id || null,
        customerName: selectedCustomer?.name || 'সাধারণ ক্রেতা',
        customerPhone: selectedCustomer?.phone || '',
        customerAddress: selectedCustomer?.address || '',
        pointsEarned,
        cashierId: currentUser?.uid || '',
        cashierName: salesmanName,
        salesmanId: loggedInStaff?.id || userProfile?.staffId || currentUser?.uid || '',
        salesmanName: salesmanName,
        salesmanPhone: userProfile?.phone || '',
        createdAt: serverTimestamp()
      };

      const batch = writeBatch(db);
      const saleRef = doc(collection(db, 'shops', shopId, 'sales'));
      batch.set(saleRef, saleData);

      productBatchUpdates.forEach((u) => {
        const payload = { stock: increment(-u.qty), totalSold: increment(u.qty), updatedAt: serverTimestamp() };
        if (u.batches) payload.batches = u.batches;
        batch.update(u.ref, payload);
      });

      if (selectedCustomer?.id) {
        const custUpdate = {
          totalPurchases: increment(grandTotal),
          dueAmount: increment(actualDue),
          updatedAt: serverTimestamp(),
          lastTransactionAt: serverTimestamp()
        };
        if (pointsEarned > 0) {
          custUpdate.rewardPoints = increment(pointsEarned);
        }
        batch.update(doc(db, 'shops', shopId, 'customers', selectedCustomer.id), custUpdate);

        if (actualDue > 0) {
          batch.set(doc(collection(db, 'shops', shopId, 'customer_transactions')), {
            customerId: selectedCustomer.id,
            customerName: selectedCustomer.name || 'সাধারণ ক্রেতা',
            customerPhone: selectedCustomer.phone || '',
            type: 'sale_due',
            invoiceNo,
            billAmount: grandTotal,
            paidAmount: actualPaid,
            dueAmount: actualDue,
            paymentMethod,
            note: 'মোবাইল অ্যাপ থেকে বাকিতে বিক্রয়',
            year: n.getFullYear(),
            date: n.toISOString(),
            recordedBy: salesmanName,
            createdAt: serverTimestamp()
          });
        }
      }

      await batch.commit();

      if (actualPaid > 0) {
        creditAccountFromSale(shopId, paymentMethod, actualPaid).catch(() => {});
      }

      const notifSettings = shopConfig?.notificationSettings;
      if (
        notifSettings?.invoiceSmsEnabled &&
        selectedCustomer?.phone &&
        selectedCustomer.phone.trim().length >= 10 &&
        (!notifSettings.invoiceSmsOnlyWithDue || actualDue > 0)
      ) {
        let smsText = notifSettings.invoiceSmsTemplate || 'ধন্যবাদ {customerName}! {shopName} থেকে আপনার বিল #{invoiceNo} মোট {grandTotal}৳।';
        const vars = {
          customerName: selectedCustomer.name || 'গ্রাহক',
          shopName,
          invoiceNo,
          grandTotal,
          paidAmount: actualPaid,
          dueAmount: actualDue
        };
        Object.keys(vars).forEach((k) => {
          smsText = smsText.split(`{${k}}`).join(String(vars[k]));
        });
        sendShopSMS(shopId, selectedCustomer.phone, smsText, `Invoice #${invoiceNo}`).catch(() => {});
      }

      toast.success('বিক্রয় সম্পন্ন ও অ্যাকাউন্টস আপডেট হয়েছে!');
      setCreatedInvoice({ id: saleRef.id, ...saleData, createdAt: new Date() });
      setCart([]);
      setSelectedCustomer(null);
      setCheckoutCustomerSearch('');
      setDiscountVal(0);
      setPaidAmount('');
      setIsCartOpen(false);
    } catch (err) {
      console.error('Mobile PWA checkout error:', err);
      toast.error('বিক্রয় সম্পন্ন করতে সমস্যা হয়েছে');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCollectDue = async (e) => {
    e.preventDefault();
    const amt = Number(dueCollectAmount) || 0;
    if (amt <= 0) {
      toast.error('সঠিক পরিমাণ লিখুন');
      return;
    }
    setCollectingDue(true);
    try {
      await recordCustomerTransaction(shopId, {
        customerId: dueCollectCust.id,
        customerName: dueCollectCust.name,
        customerPhone: dueCollectCust.phone || '',
        type: 'payment',
        billAmount: 0,
        paidAmount: amt,
        dueAmount: -amt,
        paymentMethod: dueCollectMethod,
        note: `মোবাইল অ্যাপ হতে বাকি আদায় (${salesmanName})`,
        recordedBy: salesmanName
      });
      toast.success(`${formatCurrency(amt)} বাকি আদায় সম্পন্ন!`);
      setDueCollectCust(null);
      setDueCollectAmount('');
    } catch (err) {
      toast.error('বাকি আদায়ে সমস্যা হয়েছে');
    } finally {
      setCollectingDue(false);
    }
  };

  const filteredProducts = products.filter((p) => {
    const matchCat = selectedCategory === 'All' || p.category === selectedCategory;
    if (!matchCat) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (p.name || '').toLowerCase().includes(q) || (p.nameBn || '').includes(q) || (p.barcode || '').toLowerCase().includes(q);
  });

  const filteredCustomers = customers.filter((c) => {
    if (!customerSearch.trim()) return true;
    const q = customerSearch.toLowerCase();
    return (c.name || '').toLowerCase().includes(q) || (c.phone || '').includes(q);
  });

  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9', paddingBottom: '82px', fontFamily: "'Hind Siliguri', 'Inter', sans-serif" }}>
      {/* Premium Mobile App Header */}
      <header style={{
        position: 'sticky',
        top: 0,
        zIndex: 50,
        background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
        color: '#ffffff',
        padding: '12px 16px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        boxShadow: '0 4px 12px rgba(15, 23, 42, 0.25)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {shopLogo ? (
            <img src={shopLogo} alt={shopName} style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#ffffff', objectFit: 'contain', padding: '2px' }} />
          ) : (
            <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#2563eb', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '900', fontSize: '13px' }}>
              POS
            </div>
          )}
          <div>
            <div style={{ fontSize: '15px', fontWeight: '800', lineHeight: 1.2 }}>{shopName}</div>
            <div style={{ fontSize: '11px', color: '#94a3b8' }}>👤 {salesmanName} • সেলসম্যান অ্যাপ</div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <button
            onClick={handleInstallPWA}
            title="হোম স্ক্রিনে অ্যাপ ইনস্টল করুন"
            style={{
              background: canInstall ? '#10b981' : 'rgba(255,255,255,0.12)',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              padding: '6px 9px',
              fontSize: '11px',
              fontWeight: '700',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              cursor: 'pointer'
            }}
          >
            <MdGetApp size={15} /> ইনস্টল
          </button>
          <button
            onClick={() => navigate('/dashboard')}
            title="ড্যাশবোর্ড মোডে যান"
            style={{ background: 'rgba(255,255,255,0.1)', color: '#cbd5e1', border: 'none', borderRadius: '8px', padding: '6px 8px', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
          >
            <MdDesktopWindows size={16} />
          </button>
          <button
            onClick={() => logout().then(() => navigate('/poserp'))}
            title="লগআউট"
            style={{ background: 'rgba(239,68,68,0.2)', color: '#fca5a5', border: 'none', borderRadius: '8px', padding: '6px 8px', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
          >
            <MdLogout size={16} />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main style={{ maxWidth: '720px', margin: '0 auto', padding: '14px' }}>
        {/* TAB 1: HOME (Salesman Dashboard & Incentives) */}
        {activeTab === 'home' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)', borderRadius: '16px', padding: '18px', color: '#ffffff', boxShadow: '0 8px 20px rgba(37, 99, 235, 0.25)' }}>
              <div style={{ fontSize: '12px', opacity: 0.9 }}>আজকের মোট বিক্রয়</div>
              <div style={{ fontSize: '28px', fontWeight: '900', margin: '4px 0' }}>{formatCurrency(myTodayRevenue)}</div>
              <div style={{ fontSize: '12px', opacity: 0.9 }}>আজ মোট {myTodaySales.length} টি মেমো সম্পন্ন হয়েছে</div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div style={{ background: '#ffffff', borderRadius: '14px', padding: '14px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <MdTrendingUp color="#7c3aed" /> চলতি মাসের বিক্রয়
                </div>
                <div style={{ fontSize: '19px', fontWeight: '800', color: '#0f172a', marginTop: '4px' }}>{formatCurrency(myMonthRevenue)}</div>
                <div style={{ fontSize: '11px', color: '#64748b' }}>{myMonthSales.length} টি ইনভয়েস</div>
              </div>

              <div style={{ background: '#fffaf5', borderRadius: '14px', padding: '14px', border: '1px solid #fed7aa' }}>
                <div style={{ fontSize: '11px', color: '#ea580c', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <MdStars color="#ea580c" /> চলতি মাসের ইনসেন্টিভ
                </div>
                <div style={{ fontSize: '19px', fontWeight: '800', color: '#c2410c', marginTop: '4px' }}>{formatCurrency(myMonthIncentive)}</div>
                <div style={{ fontSize: '11px', color: '#ea580c' }}>আজ: {formatCurrency(myTodayIncentive)}</div>
              </div>
            </div>

            {myMonthlyTarget > 0 && (
              <div style={{ background: '#ffffff', borderRadius: '14px', padding: '16px', border: '1px solid #e2e8f0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: '700', marginBottom: '6px' }}>
                  <span>🎯 মাসিক সেলস টার্গেট ({formatCurrency(myMonthlyTarget)})</span>
                  <span style={{ color: '#059669' }}>{targetProgress}%</span>
                </div>
                <div style={{ height: '10px', background: '#e2e8f0', borderRadius: '10px', overflow: 'hidden' }}>
                  <div style={{ width: `${targetProgress}%`, height: '100%', background: 'linear-gradient(90deg, #10b981, #2563eb)', borderRadius: '10px' }} />
                </div>
              </div>
            )}

            <button
              onClick={() => setActiveTab('pos')}
              style={{
                padding: '14px',
                borderRadius: '14px',
                border: 'none',
                background: '#059669',
                color: '#ffffff',
                fontWeight: '800',
                fontSize: '15px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px'
              }}
            >
              <MdPointOfSale size={20} /> নতুন বিক্রয় শুরু করুন
            </button>

            {/* Quick Access Grid for All Salesman Dashboard Features */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
              {[
                { id: 'sales', label: 'বিক্রয় ও ইনভয়েস', sub: 'মেমো দেখুন ও প্রিন্ট', icon: <MdReceipt size={22} color="#2563eb" />, bg: '#eff6ff', border: '#bfdbfe' },
                { id: 'returns', label: 'পণ্য রিটার্ন ও রিফান্ড', sub: 'রিটার্ন নিন ও টাকা ফেরত', icon: <MdAssignmentReturn size={22} color="#dc2626" />, bg: '#fef2f2', border: '#fecaca' },
                { id: 'customers', label: 'গ্রাহক ও বাকি খাতা', sub: 'বাকি টাকা আদায় করুন', icon: <MdPeople size={22} color="#7c3aed" />, bg: '#f5f3ff', border: '#ddd6fe' },
                { id: 'cash', label: 'দৈনিক ক্যাশ ও শিফট', sub: 'হিসাব ও রিপোর্ট জমা দিন', icon: <MdPayments size={22} color="#059669" />, bg: '#ecfdf5', border: '#a7f3d0' }
              ].map((item) => (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  style={{
                    background: item.bg,
                    border: `1px solid ${item.border}`,
                    borderRadius: '14px',
                    padding: '14px 12px',
                    textAlign: 'left',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px'
                  }}
                >
                  {item.icon}
                  <div style={{ fontSize: '13px', fontWeight: '800', color: '#0f172a', marginTop: '4px' }}>{item.label}</div>
                  <div style={{ fontSize: '11px', color: '#475569' }}>{item.sub}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* TAB 2: MOBILE POS */}
        {activeTab === 'pos' && (
          <div>
            {/* Search & Pricing Tier */}
            <div style={{ background: '#ffffff', borderRadius: '14px', padding: '12px', border: '1px solid #e2e8f0', marginBottom: '12px' }}>
              <div style={{ position: 'relative', marginBottom: '10px' }}>
                <MdSearch size={20} style={{ position: 'absolute', left: '10px', top: '10px', color: '#94a3b8' }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="পণ্যের নাম বা বারকোড..."
                  style={{ width: '100%', padding: '9px 12px 9px 36px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '14px', outline: 'none' }}
                />
              </div>

              <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
                {[
                  { id: 'retail', label: 'খুচরা' },
                  { id: 'wholesale', label: 'পাইকারি' },
                  { id: 'dealer', label: 'ডিলার' }
                ].map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setPricingTier(t.id)}
                    style={{
                      flex: 1,
                      padding: '6px',
                      borderRadius: '8px',
                      border: `1.5px solid ${pricingTier === t.id ? '#2563eb' : '#e2e8f0'}`,
                      background: pricingTier === t.id ? '#eff6ff' : '#ffffff',
                      color: pricingTier === t.id ? '#1d4ed8' : '#64748b',
                      fontSize: '12px',
                      fontWeight: '700',
                      cursor: 'pointer'
                    }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
                {categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: '16px',
                      border: 'none',
                      background: selectedCategory === cat ? '#0f172a' : '#f1f5f9',
                      color: selectedCategory === cat ? '#ffffff' : '#475569',
                      fontSize: '12px',
                      fontWeight: '700',
                      whiteSpace: 'nowrap',
                      cursor: 'pointer'
                    }}
                  >
                    {cat === 'All' ? 'সকল' : cat}
                  </button>
                ))}
              </div>
            </div>

            {/* 2-Column Mobile Product Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
              {filteredProducts.slice(0, 40).map((p) => {
                const stock = Number(p.stock) || 0;
                const inCart = cart.find((c) => c.productId === p.id);
                return (
                  <div
                    key={p.id}
                    onClick={() => addToCart(p)}
                    style={{
                      background: '#ffffff',
                      borderRadius: '12px',
                      padding: '10px',
                      border: `1.5px solid ${inCart ? '#2563eb' : '#e2e8f0'}`,
                      opacity: stock <= 0 ? 0.55 : 1,
                      cursor: 'pointer',
                      position: 'relative',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between'
                    }}
                  >
                    {inCart && (
                      <span style={{ position: 'absolute', top: '6px', right: '6px', background: '#2563eb', color: '#fff', borderRadius: '10px', padding: '1px 7px', fontSize: '11px', fontWeight: '800' }}>
                        {inCart.quantity}
                      </span>
                    )}
                    <div>
                      <div style={{ height: '64px', background: '#f8fafc', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '8px', overflow: 'hidden' }}>
                        {p.imageUrl ? <img src={p.imageUrl} alt={p.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ fontSize: '24px' }}>📦</span>}
                      </div>
                      <div style={{ fontSize: '13px', fontWeight: '700', color: '#0f172a', lineHeight: '1.25', marginBottom: '4px' }}>{p.name}</div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px' }}>
                      <span style={{ fontSize: '14px', fontWeight: '800', color: '#2563eb' }}>{formatCurrency(getTierPrice(p))}</span>
                      <span style={{ fontSize: '10px', fontWeight: '700', color: stock <= 0 ? '#dc2626' : '#059669' }}>
                        {stock <= 0 ? 'শেষ' : `${stock} ${p.unit || ''}`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Floating Cart Bar */}
            {cart.length > 0 && (
              <div style={{ position: 'fixed', bottom: '74px', left: '12px', right: '12px', zIndex: 45, maxWidth: '696px', margin: '0 auto' }}>
                <button
                  onClick={() => setIsCartOpen(true)}
                  style={{
                    width: '100%',
                    padding: '13px 18px',
                    borderRadius: '14px',
                    border: 'none',
                    background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                    color: '#ffffff',
                    fontWeight: '800',
                    fontSize: '15px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    boxShadow: '0 10px 25px rgba(5, 150, 105, 0.4)',
                    cursor: 'pointer'
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <MdShoppingCart size={20} /> {cart.reduce((s, i) => s + i.quantity, 0)} আইটেম
                  </span>
                  <span>চেকআউট • {formatCurrency(grandTotal)} →</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: MY SALES */}
        {activeTab === 'sales' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '800', margin: 0, color: '#0f172a' }}>আমার বিক্রয়সমূহ ({mySales.length})</h3>
              <button
                onClick={() => setActiveTab('returns')}
                style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', fontSize: '12px', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                <MdAssignmentReturn size={15} /> রিটার্ন ও রিফান্ড
              </button>
            </div>
            {mySales.slice(0, 50).map((s) => (
              <div
                key={s.id}
                onClick={() => setCreatedInvoice(s)}
                style={{ background: '#ffffff', borderRadius: '12px', padding: '12px 14px', border: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
              >
                <div>
                  <div style={{ fontWeight: '800', fontSize: '13px', color: '#0f172a' }}>#{s.invoiceNo} • {s.customerName || 'সাধারণ ক্রেতা'}</div>
                  <div style={{ fontSize: '11px', color: '#64748b' }}>{formatDateTime(s.createdAt)} • {s.paymentMethod}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: '800', fontSize: '14px', color: '#2563eb' }}>{formatCurrency(s.grandTotal)}</div>
                  {(Number(s.dueAmount) || 0) > 0 && (
                    <span style={{ fontSize: '10px', color: '#dc2626', fontWeight: '700' }}>বাকি: {formatCurrency(s.dueAmount)}</span>
                  )}
                </div>
              </div>
            ))}
            {mySales.length === 0 && (
              <div style={{ textAlign: 'center', padding: '40px', color: '#94a3b8' }}>কোনো বিক্রয় পাওয়া যায়নি</div>
            )}
          </div>
        )}

        {/* TAB 4: CUSTOMERS & DUE COLLECTION */}
        {activeTab === 'customers' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="কাস্টমার নাম বা মোবাইল..."
                style={{ flex: 1, padding: '9px 12px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '13px' }}
              />
              <button
                onClick={() => setIsAddCustomerOpen(true)}
                style={{ padding: '9px 14px', borderRadius: '10px', border: 'none', background: '#2563eb', color: '#fff', fontWeight: '700', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}
              >
                <MdPersonAdd size={16} /> নতুন
              </button>
            </div>

            {filteredCustomers.map((c) => {
              const due = Number(c.dueAmount) || 0;
              return (
                <div key={c.id} style={{ background: '#ffffff', borderRadius: '12px', padding: '12px 14px', border: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: '800', fontSize: '14px', color: '#0f172a' }}>{c.name}</div>
                    <div style={{ fontSize: '12px', color: '#64748b' }}>{c.phone}</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>বাকি</div>
                      <div style={{ fontWeight: '800', fontSize: '14px', color: due > 0 ? '#dc2626' : '#059669' }}>{formatCurrency(due)}</div>
                    </div>
                    {due > 0 && (
                      <button
                        onClick={() => { setDueCollectCust(c); setDueCollectAmount(String(due)); }}
                        style={{ padding: '6px 10px', borderRadius: '8px', border: 'none', background: '#059669', color: '#fff', fontSize: '12px', fontWeight: '700', cursor: 'pointer' }}
                      >
                        আদায়
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* TAB 5: RETURNS & REFUNDS */}
        {activeTab === 'returns' && (
          <Suspense fallback={<div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>লোড হচ্ছে...</div>}>
            <SalesList defaultTab="return" />
          </Suspense>
        )}

        {/* TAB 6: CASH REGISTER & SHIFT HANDOVER */}
        {activeTab === 'cash' && (
          <Suspense fallback={<div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>লোড হচ্ছে...</div>}>
            <DailyCashRegister />
          </Suspense>
        )}
      </main>

      {/* Bottom Native-like Tab Bar */}
      <nav style={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: 50,
        background: '#ffffff',
        borderTop: '1px solid #e2e8f0',
        display: 'grid',
        gridTemplateColumns: 'repeat(5, 1fr)',
        padding: '6px 0',
        boxShadow: '0 -4px 12px rgba(0,0,0,0.06)'
      }}>
        {[
          { id: 'home', label: 'ড্যাশবোর্ড', icon: <MdHome size={21} /> },
          { id: 'pos', label: 'বিক্রি', icon: <MdPointOfSale size={21} /> },
          { id: 'sales', label: 'মেমো', icon: <MdReceipt size={21} /> },
          { id: 'customers', label: 'বাকি', icon: <MdPeople size={21} /> },
          { id: 'cash', label: 'ক্যাশ/শিফট', icon: <MdPayments size={21} /> }
        ].map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              style={{
                background: 'none',
                border: 'none',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '2px',
                color: active ? '#2563eb' : '#64748b',
                fontWeight: active ? '800' : '600',
                fontSize: '11px',
                cursor: 'pointer'
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Mobile Cart & Checkout Sheet */}
      {isCartOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 110, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
          <div style={{ background: '#ffffff', width: '100%', maxWidth: '600px', maxHeight: '90vh', overflowY: 'auto', borderRadius: '20px 20px 0 0', padding: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ margin: 0, fontSize: '18px', fontWeight: '800' }}>বিল ও পেমেন্ট চেকআউট</h3>
              <button onClick={() => setIsCartOpen(false)} style={{ background: '#f1f5f9', border: 'none', borderRadius: '50%', width: '32px', height: '32px', cursor: 'pointer' }}>
                <MdClose size={18} />
              </button>
            </div>

            {/* Cart Items */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '14px' }}>
              {cart.map((item, idx) => (
                <div key={item.productId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#f8fafc', padding: '8px 10px', borderRadius: '8px' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: '700', fontSize: '13px' }}>{item.name}</div>
                    <div style={{ fontSize: '11px', color: '#64748b' }}>{formatCurrency(item.price)} × {item.quantity} = <b>{formatCurrency(item.total)}</b></div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button onClick={() => updateCartQty(idx, -1)} style={{ width: '26px', height: '26px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff' }}><MdRemove size={14} /></button>
                    <span style={{ fontWeight: '800', fontSize: '13px' }}>{item.quantity}</span>
                    <button onClick={() => updateCartQty(idx, 1)} style={{ width: '26px', height: '26px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff' }}><MdAdd size={14} /></button>
                  </div>
                </div>
              ))}
            </div>

            {/* Customer Search by Mobile / Name & Select */}
            <div style={{ marginBottom: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                <label style={{ fontSize: '12px', fontWeight: '700' }}>কাস্টমার (মোবাইল নম্বর বা নাম দিয়ে খুঁজুন)</label>
                {pointsEarned > 0 && (
                  <span style={{ fontSize: '11px', fontWeight: '800', color: '#059669', background: '#ecfdf5', padding: '2px 8px', borderRadius: '6px' }}>
                    🎁 +{pointsEarned} পয়েন্ট
                  </span>
                )}
              </div>

              {selectedCustomer ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#eff6ff', border: '1px solid #bfdbfe', padding: '8px 10px', borderRadius: '8px' }}>
                  <div>
                    <div style={{ fontWeight: '800', fontSize: '13px', color: '#1e3a8a' }}>{selectedCustomer.name}</div>
                    <div style={{ fontSize: '11px', color: '#3b82f6' }}>
                      {selectedCustomer.phone} • পয়েন্ট: {Number(selectedCustomer.rewardPoints) || 0} • বাকি: {formatCurrency(selectedCustomer.dueAmount || 0)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setSelectedCustomer(null); setCheckoutCustomerSearch(''); }}
                    style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '4px 8px', fontSize: '11px', fontWeight: '700', cursor: 'pointer', color: '#dc2626' }}
                  >
                    পরিবর্তন
                  </button>
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <div style={{ position: 'relative', flex: 1 }}>
                      <MdSearch size={16} style={{ position: 'absolute', left: '9px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                      <input
                        type="text"
                        value={checkoutCustomerSearch}
                        onChange={(e) => setCheckoutCustomerSearch(e.target.value)}
                        placeholder="মোবাইল নম্বর বা নাম লিখুন (খালি রাখলে Walk-in)..."
                        style={{ width: '100%', padding: '8px 10px 8px 30px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                      />
                    </div>
                    <button type="button" onClick={() => setIsAddCustomerOpen(true)} style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', background: '#eff6ff', color: '#2563eb', fontWeight: '700', fontSize: '12px', cursor: 'pointer' }}>+ নতুন</button>
                  </div>

                  {checkoutCustomerSearch.trim() && (
                    <div style={{ marginTop: '6px', maxHeight: '140px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '8px', background: '#f8fafc' }}>
                      {customers
                        .filter((c) => {
                          const q = checkoutCustomerSearch.toLowerCase();
                          return (c.phone || '').includes(q) || (c.name || '').toLowerCase().includes(q);
                        })
                        .slice(0, 15)
                        .map((c) => (
                          <div
                            key={c.id}
                            onClick={() => { setSelectedCustomer(c); setCheckoutCustomerSearch(''); }}
                            style={{ padding: '8px 10px', borderBottom: '1px solid #e2e8f0', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px' }}
                          >
                            <div>
                              <strong style={{ color: '#0f172a' }}>{c.name}</strong>
                              <span style={{ color: '#64748b', marginLeft: '6px' }}>{c.phone}</span>
                            </div>
                            <span style={{ color: '#059669', fontWeight: '700' }}>🎁 {Number(c.rewardPoints) || 0}</span>
                          </div>
                        ))}
                      {customers.filter((c) => {
                        const q = checkoutCustomerSearch.toLowerCase();
                        return (c.phone || '').includes(q) || (c.name || '').toLowerCase().includes(q);
                      }).length === 0 && (
                        <div style={{ padding: '10px', textAlign: 'center', fontSize: '12px', color: '#64748b' }}>
                          কোনো কাস্টমার পাওয়া যায়নি — "+ নতুন" বাটনে যোগ করুন
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Discount, Payment Method, Paid Amount */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '14px' }}>
              <div>
                <label style={{ fontSize: '12px', fontWeight: '700', display: 'block', marginBottom: '4px' }}>ছাড় (৳)</label>
                <input type="number" value={discountVal} onChange={(e) => setDiscountVal(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1' }} />
              </div>
              <div>
                <label style={{ fontSize: '12px', fontWeight: '700', display: 'block', marginBottom: '4px' }}>পেমেন্ট মাধ্যম</label>
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
                  <option value="Cash">ক্যাশ (Cash)</option>
                  <option value="bKash">বিকাশ (bKash)</option>
                  <option value="Nagad">নগদ (Nagad)</option>
                  <option value="Other MFS">অন্যান্য MFS (রকেট/উপায়)</option>
                  <option value="Card">ব্যাংক/কার্ড</option>
                  <option value="Due">সম্পূর্ণ বাকি (Due)</option>
                </select>
              </div>
            </div>

            {paymentMethod !== 'Due' && (
              <div style={{ marginBottom: '14px' }}>
                <label style={{ fontSize: '12px', fontWeight: '700', display: 'block', marginBottom: '4px' }}>জমা টাকা (মোট বিল: {formatCurrency(grandTotal)})</label>
                <input
                  type="number"
                  placeholder={String(grandTotal)}
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1.5px solid #2563eb', fontSize: '16px', fontWeight: '800' }}
                />
                {actualDue > 0 && (
                  <div style={{ fontSize: '12px', color: '#dc2626', fontWeight: '700', marginTop: '4px' }}>বাকি থাকবে: {formatCurrency(actualDue)}</div>
                )}
              </div>
            )}

            <button
              onClick={handleCheckout}
              disabled={isSubmitting}
              style={{
                width: '100%',
                padding: '13px',
                borderRadius: '12px',
                border: 'none',
                background: '#059669',
                color: '#ffffff',
                fontWeight: '800',
                fontSize: '15px',
                cursor: 'pointer'
              }}
            >
              {isSubmitting ? 'প্রসেস হচ্ছে...' : `বিল সম্পন্ন করুন (${formatCurrency(grandTotal)})`}
            </button>
          </div>
        </div>
      )}

      {/* Due Collection Modal */}
      {dueCollectCust && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px' }}>
          <div style={{ background: '#fff', width: '100%', maxWidth: '400px', maxHeight: '90vh', overflowY: 'auto', borderRadius: '14px', padding: '20px' }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '17px', fontWeight: '800' }}>বাকি আদায়: {dueCollectCust.name}</h3>
            <form onSubmit={handleCollectDue} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <input type="number" step="any" min="0.01" required value={dueCollectAmount} onChange={(e) => setDueCollectAmount(e.target.value)} style={{ padding: '10px', borderRadius: '8px', border: '1.5px solid #10b981', fontSize: '16px', fontWeight: '800' }} />
              <select value={dueCollectMethod} onChange={(e) => setDueCollectMethod(e.target.value)} style={{ padding: '9px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
                <option value="Cash">ক্যাশ (Cash)</option>
                <option value="bKash">বিকাশ (bKash)</option>
                <option value="Nagad">নগদ (Nagad)</option>
                <option value="Other MFS">অন্যান্য MFS</option>
                <option value="Bank">ব্যাংক</option>
              </select>
              <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                <button type="button" onClick={() => setDueCollectCust(null)} style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff' }}>বাতিল</button>
                <button type="submit" disabled={collectingDue} style={{ padding: '8px 18px', borderRadius: '8px', border: 'none', background: '#059669', color: '#fff', fontWeight: '700' }}>
                  {collectingDue ? 'সেভ হচ্ছে...' : 'আদায় নিশ্চিত করুন'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isAddCustomerOpen && (
        <QuickAddCustomerModal
          shopId={shopId}
          onClose={() => setIsAddCustomerOpen(false)}
          onCustomerAdded={(c) => setSelectedCustomer(c)}
        />
      )}

      {createdInvoice && (
        <InvoiceViewModal
          invoice={createdInvoice}
          shopConfig={shopConfig}
          onClose={() => setCreatedInvoice(null)}
        />
      )}
    </div>
  );
};

export default SalesmanPWA;
