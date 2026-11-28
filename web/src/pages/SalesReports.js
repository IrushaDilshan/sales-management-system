import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '../shared/supabaseClient';
import { useToast } from '../shared/ToastContext';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  LuCalendar,
  LuStore,
  LuReceipt,
  LuRefreshCw,
  LuBanknote,
  LuPackage,
  LuChevronDown,
  LuChevronRight,
  LuX,
  LuFileSpreadsheet,
  LuFileText,
} from 'react-icons/lu';

export default function SalesReports() {
  const { showToast } = useToast();
  const [sales, setSales] = useState([]);
  const [shops, setShops] = useState([]);
  const [usersMap, setUsersMap] = useState({});
  const [loading, setLoading] = useState(true);

  // Filters
  const [viewMode, setViewMode] = useState('day'); // 'day' | 'shop'
  const [selectedShop, setSelectedShop] = useState('ALL');
  const [selectedSalesman, setSelectedSalesman] = useState('ALL');
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().split('T')[0];
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().split('T')[0]);

  // Expand / Inspect state
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const [inspectedSale, setInspectedSale] = useState(null);

  const fetchSalesData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [salesRes, itemsRes, shopsRes, usersRes] = await Promise.all([
        supabase
          .from('sales')
          .select('*')
          .order('sale_date', { ascending: false })
          .limit(500),
        supabase.from('sale_items').select('*'),
        supabase.from('shops').select('id, name, outlet_type, location').order('name'),
        supabase.from('users').select('id, name, role'),
      ]);

      if (salesRes.error) throw salesRes.error;

      const sList = shopsRes.data || [];
      const shopLookup = {};
      sList.forEach((s) => {
        shopLookup[s.id] = s;
      });

      const uLookup = {};
      (usersRes.data || []).forEach((u) => {
        uLookup[u.id] = u;
      });

      const itemsBySale = {};
      (itemsRes.data || []).forEach((item) => {
        if (!itemsBySale[item.sale_id]) itemsBySale[item.sale_id] = [];
        itemsBySale[item.sale_id].push(item);
      });

      const enriched = (salesRes.data || []).map((sale) => {
        const rawDate = sale.sale_date || sale.created_at || '';
        const dayKey = rawDate ? rawDate.split('T')[0] : 'Unknown';
        const shopObj = shopLookup[sale.outlet_id] || null;
        const userObj = uLookup[sale.created_by] || null;
        const lines = itemsBySale[sale.id] || [];
        const unitCount = lines.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);

        return {
          ...sale,
          dayKey,
          shopName: shopObj?.name || 'Unassigned Shop',
          outletType: shopObj?.outlet_type || '',
          salesmanName: userObj?.name || 'Field Salesman',
          totalAmountNum: parseFloat(sale.total_amount) || 0,
          items: lines,
          unitCount,
        };
      });

      setShops(sList);
      setUsersMap(uLookup);
      setSales(enriched);
    } catch (err) {
      console.error('Error fetching sales reports:', err);
      if (!silent) showToast('Failed to load sales reports.', 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchSalesData();
    const channel = supabase
      .channel('admin-sales-reports-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sales' },
        () => fetchSalesData(true)
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchSalesData]);

  const salesmenList = useMemo(() => {
    const ids = Array.from(new Set(sales.map((s) => s.created_by).filter(Boolean)));
    return ids.map((id) => ({
      id,
      name: usersMap[id]?.name || 'Field Salesman',
    }));
  }, [sales, usersMap]);

  const filteredSales = useMemo(() => {
    return sales.filter((s) => {
      if (dateFrom && s.dayKey < dateFrom) return false;
      if (dateTo && s.dayKey > dateTo) return false;
      if (selectedShop !== 'ALL' && s.outlet_id !== selectedShop) return false;
      if (selectedSalesman !== 'ALL' && s.created_by !== selectedSalesman) return false;
      return true;
    });
  }, [sales, dateFrom, dateTo, selectedShop, selectedSalesman]);

  const stats = useMemo(() => {
    const totalRevenue = filteredSales.reduce((sum, s) => sum + s.totalAmountNum, 0);
    const totalInvoices = filteredSales.length;
    const activeShops = new Set(filteredSales.map((s) => s.outlet_id).filter(Boolean)).size;
    const totalUnits = filteredSales.reduce((sum, s) => sum + s.unitCount, 0);
    return { totalRevenue, totalInvoices, activeShops, totalUnits };
  }, [filteredSales]);

  // Day-by-Day grouping (with shop breakdown inside each day)
  const dayGroups = useMemo(() => {
    const map = {};
    filteredSales.forEach((s) => {
      if (!map[s.dayKey]) {
        map[s.dayKey] = {
          key: s.dayKey,
          total: 0,
          invoices: [],
          shopTotals: {},
        };
      }
      map[s.dayKey].total += s.totalAmountNum;
      map[s.dayKey].invoices.push(s);
      const sKey = s.outlet_id || 'unknown';
      if (!map[s.dayKey].shopTotals[sKey]) {
        map[s.dayKey].shopTotals[sKey] = {
          shopId: sKey,
          shopName: s.shopName,
          count: 0,
          total: 0,
        };
      }
      map[s.dayKey].shopTotals[sKey].count += 1;
      map[s.dayKey].shopTotals[sKey].total += s.totalAmountNum;
    });
    return Object.values(map).sort((a, b) => b.key.localeCompare(a.key));
  }, [filteredSales]);

  // Shop-by-Shop grouping (with day breakdown inside each shop)
  const shopGroups = useMemo(() => {
    const map = {};
    filteredSales.forEach((s) => {
      const sKey = s.outlet_id || 'unknown';
      if (!map[sKey]) {
        map[sKey] = {
          key: sKey,
          shopName: s.shopName,
          outletType: s.outletType,
          total: 0,
          invoices: [],
          dayTotals: {},
        };
      }
      map[sKey].total += s.totalAmountNum;
      map[sKey].invoices.push(s);
      if (!map[sKey].dayTotals[s.dayKey]) {
        map[sKey].dayTotals[s.dayKey] = {
          dayKey: s.dayKey,
          count: 0,
          total: 0,
        };
      }
      map[sKey].dayTotals[s.dayKey].count += 1;
      map[sKey].dayTotals[s.dayKey].total += s.totalAmountNum;
    });
    return Object.values(map).sort((a, b) => b.total - a.total);
  }, [filteredSales]);

  const toggleGroup = (key) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const applyQuickRange = (days) => {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - days);
    setDateTo(end.toISOString().split('T')[0]);
    setDateFrom(start.toISOString().split('T')[0]);
  };

  const formatLKR = (val) =>
    `Rs. ${(Number(val) || 0).toLocaleString('en-LK', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  const formatDayLabel = (dayKey) => {
    if (!dayKey || dayKey === 'Unknown') return 'Unknown Date';
    const d = new Date(`${dayKey}T00:00:00`);
    return d.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const handleDownloadExcel = () => {
    if (filteredSales.length === 0) {
      showToast('No sales records to export.', 'warning');
      return;
    }

    const wb = XLSX.utils.book_new();

    // Sheet 1: Detailed Invoices
    const invoiceRows = filteredSales.map((inv) => ({
      Date: inv.dayKey,
      'Invoice Number': inv.invoice_number || `#${inv.id}`,
      'Shop Name': inv.shopName,
      'Outlet Type': inv.outletType || '-',
      Salesman: inv.salesmanName,
      Items: (inv.items || []).map((i) => `${i.product_name} x${i.quantity}`).join(', ') || '-',
      'Units Sold': inv.unitCount,
      'Payment Method': (inv.payment_method || 'cash').toUpperCase(),
      'Total Amount (LKR)': Number(inv.totalAmountNum.toFixed(2)),
    }));
    invoiceRows.push({
      Date: 'TOTAL',
      'Invoice Number': `${stats.totalInvoices} invoices`,
      'Shop Name': '',
      'Outlet Type': '',
      Salesman: '',
      Items: '',
      'Units Sold': stats.totalUnits,
      'Payment Method': '',
      'Total Amount (LKR)': Number(stats.totalRevenue.toFixed(2)),
    });

    const wsInvoices = XLSX.utils.json_to_sheet(invoiceRows);
    wsInvoices['!cols'] = [
      { wch: 14 },
      { wch: 24 },
      { wch: 22 },
      { wch: 14 },
      { wch: 18 },
      { wch: 36 },
      { wch: 12 },
      { wch: 16 },
      { wch: 18 },
    ];
    XLSX.utils.book_append_sheet(wb, wsInvoices, 'Sales Invoices');

    // Sheet 2: Day by Day Summary
    const dayRows = dayGroups.map((g) => ({
      Date: g.key,
      Invoices: g.invoices.length,
      'Active Shops': Object.keys(g.shopTotals).length,
      'Total Revenue (LKR)': Number(g.total.toFixed(2)),
    }));
    const wsDays = XLSX.utils.json_to_sheet(dayRows);
    wsDays['!cols'] = [{ wch: 16 }, { wch: 12 }, { wch: 14 }, { wch: 20 }];
    XLSX.utils.book_append_sheet(wb, wsDays, 'Day by Day');

    // Sheet 3: Shop by Shop Summary
    const shopRows = shopGroups.map((g) => ({
      'Shop Name': g.shopName,
      'Outlet Type': g.outletType || '-',
      Invoices: g.invoices.length,
      'Active Days': Object.keys(g.dayTotals).length,
      'Total Revenue (LKR)': Number(g.total.toFixed(2)),
    }));
    const wsShops = XLSX.utils.json_to_sheet(shopRows);
    wsShops['!cols'] = [{ wch: 24 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 20 }];
    XLSX.utils.book_append_sheet(wb, wsShops, 'Shop by Shop');

    XLSX.writeFile(wb, `NLDB_Sales_Report_${dateFrom}_to_${dateTo}.xlsx`);
    showToast('Modern Excel (.xlsx) report downloaded.', 'success');
  };

  const handleDownloadPDF = () => {
    if (filteredSales.length === 0) {
      showToast('No sales records to export.', 'warning');
      return;
    }

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();

    // Header Banner
    doc.setFillColor(15, 23, 42); // slate-900
    doc.rect(0, 0, pageWidth, 28, 'F');
    doc.setFillColor(16, 185, 129); // emerald-500 accent bar
    doc.rect(0, 28, pageWidth, 1.5, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text('NLDB Sales Management', 14, 12);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(203, 213, 225);
    doc.text('Salesman Sales Report (Day by Day & Shop by Shop)', 14, 19);
    doc.text(`Period: ${dateFrom} to ${dateTo}`, pageWidth - 14, 12, { align: 'right' });
    doc.text(`Generated: ${new Date().toLocaleDateString()}`, pageWidth - 14, 19, { align: 'right' });

    // KPI Summary Cards
    const kpis = [
      { label: 'TOTAL REVENUE', value: formatLKR(stats.totalRevenue) },
      { label: 'INVOICES', value: String(stats.totalInvoices) },
      { label: 'ACTIVE SHOPS', value: String(stats.activeShops) },
      { label: 'UNITS SOLD', value: String(stats.totalUnits) },
    ];
    const cardGap = 4;
    const cardWidth = (pageWidth - 28 - cardGap * 3) / 4;
    kpis.forEach((k, idx) => {
      const x = 14 + idx * (cardWidth + cardGap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x, 35, cardWidth, 18, 2, 2, 'FD');
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(100, 116, 139);
      doc.text(k.label, x + 3, 41);
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text(k.value, x + 3, 49);
    });

    // Main Invoices Table
    autoTable(doc, {
      startY: 59,
      head: [['Date', 'Invoice', 'Shop', 'Salesman', 'Items', 'Amount (LKR)']],
      body: filteredSales.map((inv) => [
        inv.dayKey,
        inv.invoice_number || `#${inv.id}`,
        inv.shopName,
        inv.salesmanName,
        (inv.items || []).map((i) => `${i.product_name} x${i.quantity}`).join(', ') || '-',
        inv.totalAmountNum.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      ]),
      foot: [['TOTAL', `${stats.totalInvoices} bills`, '', '', `${stats.totalUnits} units`, formatLKR(stats.totalRevenue)]],
      theme: 'grid',
      headStyles: {
        fillColor: [16, 185, 129],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.5,
      },
      footStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: 8.5,
      },
      styles: {
        fontSize: 8,
        cellPadding: 3,
        textColor: [30, 41, 59],
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { cellWidth: 22 },
        1: { cellWidth: 32 },
        2: { cellWidth: 32 },
        3: { cellWidth: 26 },
        4: { cellWidth: 'auto' },
        5: { halign: 'right', cellWidth: 28, fontStyle: 'bold' },
      },
    });

    doc.save(`NLDB_Sales_Report_${dateFrom}_to_${dateTo}.pdf`);
    showToast('Modern PDF report downloaded.', 'success');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 mb-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span>Live Field Salesman Submissions</span>
          </div>
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-zinc-950 dark:text-white">
            Salesman Sales Reports
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-0.5">
            Track salesman-submitted POS sales day by day and shop by shop in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
          <button
            onClick={handleDownloadExcel}
            className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-card transition-colors"
          >
            <LuFileSpreadsheet className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>
          <button
            onClick={handleDownloadPDF}
            className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-card transition-colors"
          >
            <LuFileText className="w-3.5 h-3.5" />
            <span>PDF</span>
          </button>
          <button
            onClick={() => fetchSalesData()}
            className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-200 shadow-card transition-colors"
          >
            <LuRefreshCw className={`w-3.5 h-3.5 text-zinc-400 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-5 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Revenue</span>
            <span className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <LuBanknote className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-xl font-bold font-mono tracking-tight text-zinc-950 dark:text-white">
              {formatLKR(stats.totalRevenue)}
            </div>
            <div className="text-xs text-zinc-400 mt-1">Across filtered period</div>
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-5 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Sales Invoices</span>
            <span className="w-8 h-8 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
              <LuReceipt className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold font-mono tracking-tight text-zinc-950 dark:text-white">
              {stats.totalInvoices}
            </div>
            <div className="text-xs text-zinc-400 mt-1">Submitted bills</div>
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-5 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Reporting Shops</span>
            <span className="w-8 h-8 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <LuStore className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold font-mono tracking-tight text-zinc-950 dark:text-white">
              {stats.activeShops}
            </div>
            <div className="text-xs text-zinc-400 mt-1">Outlets with sales</div>
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-5 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Units Sold</span>
            <span className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <LuPackage className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold font-mono tracking-tight text-zinc-950 dark:text-white">
              {stats.totalUnits}
            </div>
            <div className="text-xs text-zinc-400 mt-1">Total item quantity</div>
          </div>
        </div>
      </div>

      {/* Filters & View Toggle */}
      <div className="bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-4 shadow-card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* View Mode Switch */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800">
            <button
              onClick={() => setViewMode('day')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                viewMode === 'day'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <LuCalendar className="w-3.5 h-3.5" />
              <span>Day by Day</span>
            </button>
            <button
              onClick={() => setViewMode('shop')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                viewMode === 'shop'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <LuStore className="w-3.5 h-3.5" />
              <span>Shop by Shop</span>
            </button>
          </div>

          {/* Quick Range Pills */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => applyQuickRange(0)}
              className="px-2.5 py-1 rounded-md text-xs font-semibold bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
            >
              Today
            </button>
            <button
              onClick={() => applyQuickRange(7)}
              className="px-2.5 py-1 rounded-md text-xs font-semibold bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
            >
              7 Days
            </button>
            <button
              onClick={() => applyQuickRange(30)}
              className="px-2.5 py-1 rounded-md text-xs font-semibold bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
            >
              30 Days
            </button>
          </div>
        </div>

        {/* Filter Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 mb-1">
              Shop / Outlet
            </label>
            <select
              value={selectedShop}
              onChange={(e) => setSelectedShop(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100"
            >
              <option value="ALL">All Shops</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 mb-1">
              Salesman
            </label>
            <select
              value={selectedSalesman}
              onChange={(e) => setSelectedSalesman(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100"
            >
              <option value="ALL">All Salesmen</option>
              {salesmenList.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Grouped Results */}
      {loading ? (
        <div className="bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-12 text-center text-sm text-zinc-400">
          Loading salesman sales reports...
        </div>
      ) : filteredSales.length === 0 ? (
        <div className="bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-12 text-center text-sm text-zinc-400">
          No sales records found for the selected filters.
        </div>
      ) : viewMode === 'day' ? (
        <div className="space-y-4">
          {dayGroups.map((group) => {
            const isCollapsed = Boolean(collapsedGroups[group.key]);
            const shopBreakdown = Object.values(group.shopTotals).sort((a, b) => b.total - a.total);
            return (
              <div
                key={group.key}
                className="bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 shadow-card overflow-hidden"
              >
                <button
                  onClick={() => toggleGroup(group.key)}
                  className="w-full px-5 py-4 flex flex-wrap items-center justify-between gap-3 bg-zinc-50/70 dark:bg-zinc-900/40 border-b border-zinc-200/70 dark:border-zinc-800/70 text-left"
                >
                  <div className="flex items-center gap-3">
                    {isCollapsed ? (
                      <LuChevronRight className="w-4 h-4 text-zinc-400" />
                    ) : (
                      <LuChevronDown className="w-4 h-4 text-zinc-400" />
                    )}
                    <div>
                      <div className="text-sm font-bold text-zinc-950 dark:text-white">
                        {formatDayLabel(group.key)}
                      </div>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400">
                        {group.invoices.length} invoice{group.invoices.length !== 1 ? 's' : ''} · {shopBreakdown.length} shop{shopBreakdown.length !== 1 ? 's' : ''}
                      </div>
                    </div>
                  </div>
                  <div className="text-sm font-bold font-mono text-emerald-600 dark:text-emerald-400">
                    {formatLKR(group.total)}
                  </div>
                </button>

                {!isCollapsed && (
                  <div className="p-4 space-y-4">
                    {/* Shop-by-shop pills for this day */}
                    <div className="flex flex-wrap gap-2">
                      {shopBreakdown.map((sb) => (
                        <div
                          key={sb.shopId}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-zinc-100/80 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800 text-xs"
                        >
                          <LuStore className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                          <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                            {sb.shopName}
                          </span>
                          <span className="text-zinc-400">({sb.count})</span>
                          <span className="font-mono font-bold text-zinc-950 dark:text-white">
                            {formatLKR(sb.total)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Invoices table */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-zinc-200/70 dark:border-zinc-800 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                            <th className="py-2 pr-3">Invoice</th>
                            <th className="py-2 px-3">Shop</th>
                            <th className="py-2 px-3">Salesman</th>
                            <th className="py-2 px-3">Items</th>
                            <th className="py-2 px-3">Payment</th>
                            <th className="py-2 pl-3 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900 text-xs">
                          {group.invoices.map((inv) => (
                            <tr
                              key={inv.id}
                              onClick={() => setInspectedSale(inv)}
                              className="hover:bg-zinc-50 dark:hover:bg-zinc-900/50 cursor-pointer"
                            >
                              <td className="py-2.5 pr-3 font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                                {inv.invoice_number || `#${inv.id}`}
                              </td>
                              <td className="py-2.5 px-3 font-medium text-zinc-700 dark:text-zinc-300">
                                {inv.shopName}
                              </td>
                              <td className="py-2.5 px-3 text-zinc-500 dark:text-zinc-400">
                                {inv.salesmanName}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-zinc-600 dark:text-zinc-300">
                                {inv.items.length} ({inv.unitCount} units)
                              </td>
                              <td className="py-2.5 px-3 capitalize text-zinc-500 dark:text-zinc-400">
                                {inv.payment_method || 'cash'}
                              </td>
                              <td className="py-2.5 pl-3 text-right font-mono font-bold text-zinc-950 dark:text-white">
                                {formatLKR(inv.totalAmountNum)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-4">
          {shopGroups.map((group) => {
            const isCollapsed = Boolean(collapsedGroups[group.key]);
            const dayBreakdown = Object.values(group.dayTotals).sort((a, b) =>
              b.dayKey.localeCompare(a.dayKey)
            );
            return (
              <div
                key={group.key}
                className="bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 shadow-card overflow-hidden"
              >
                <button
                  onClick={() => toggleGroup(group.key)}
                  className="w-full px-5 py-4 flex flex-wrap items-center justify-between gap-3 bg-zinc-50/70 dark:bg-zinc-900/40 border-b border-zinc-200/70 dark:border-zinc-800/70 text-left"
                >
                  <div className="flex items-center gap-3">
                    {isCollapsed ? (
                      <LuChevronRight className="w-4 h-4 text-zinc-400" />
                    ) : (
                      <LuChevronDown className="w-4 h-4 text-zinc-400" />
                    )}
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-zinc-950 dark:text-white">
                          {group.shopName}
                        </span>
                        {group.outletType && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400">
                            {group.outletType}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400">
                        {group.invoices.length} invoice{group.invoices.length !== 1 ? 's' : ''} · {dayBreakdown.length} active day{dayBreakdown.length !== 1 ? 's' : ''}
                      </div>
                    </div>
                  </div>
                  <div className="text-sm font-bold font-mono text-emerald-600 dark:text-emerald-400">
                    {formatLKR(group.total)}
                  </div>
                </button>

                {!isCollapsed && (
                  <div className="p-4 space-y-4">
                    {/* Day-by-day pills for this shop */}
                    <div className="flex flex-wrap gap-2">
                      {dayBreakdown.map((db) => (
                        <div
                          key={db.dayKey}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-zinc-100/80 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800 text-xs"
                        >
                          <LuCalendar className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                          <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                            {db.dayKey}
                          </span>
                          <span className="text-zinc-400">({db.count})</span>
                          <span className="font-mono font-bold text-zinc-950 dark:text-white">
                            {formatLKR(db.total)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Invoices table */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-zinc-200/70 dark:border-zinc-800 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                            <th className="py-2 pr-3">Date</th>
                            <th className="py-2 px-3">Invoice</th>
                            <th className="py-2 px-3">Salesman</th>
                            <th className="py-2 px-3">Items</th>
                            <th className="py-2 px-3">Payment</th>
                            <th className="py-2 pl-3 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900 text-xs">
                          {group.invoices.map((inv) => (
                            <tr
                              key={inv.id}
                              onClick={() => setInspectedSale(inv)}
                              className="hover:bg-zinc-50 dark:hover:bg-zinc-900/50 cursor-pointer"
                            >
                              <td className="py-2.5 pr-3 font-mono text-zinc-600 dark:text-zinc-300">
                                {inv.dayKey}
                              </td>
                              <td className="py-2.5 px-3 font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                                {inv.invoice_number || `#${inv.id}`}
                              </td>
                              <td className="py-2.5 px-3 text-zinc-500 dark:text-zinc-400">
                                {inv.salesmanName}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-zinc-600 dark:text-zinc-300">
                                {inv.items.length} ({inv.unitCount} units)
                              </td>
                              <td className="py-2.5 px-3 capitalize text-zinc-500 dark:text-zinc-400">
                                {inv.payment_method || 'cash'}
                              </td>
                              <td className="py-2.5 pl-3 text-right font-mono font-bold text-zinc-950 dark:text-white">
                                {formatLKR(inv.totalAmountNum)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Invoice Detail Modal */}
      {inspectedSale && (
        <div
          className="fixed inset-0 !mt-0 z-50 bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setInspectedSale(null)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-float overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-zinc-950 dark:text-white">
                  {inspectedSale.invoice_number || `Sale #${inspectedSale.id}`}
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  {inspectedSale.shopName} · {inspectedSale.salesmanName} · {inspectedSale.dayKey}
                </p>
              </div>
              <button
                onClick={() => setInspectedSale(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <LuX className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-3 max-h-[60vh] overflow-y-auto">
              {(inspectedSale.items || []).length === 0 ? (
                <div className="text-xs text-zinc-400 text-center py-6">
                  No line items recorded for this invoice.
                </div>
              ) : (
                inspectedSale.items.map((line) => (
                  <div
                    key={line.id}
                    className="flex items-center justify-between py-2 border-b border-zinc-100 dark:border-zinc-900 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {line.product_name}
                      </div>
                      <div className="text-zinc-400">
                        {line.quantity} × {formatLKR(line.unit_price)}
                      </div>
                    </div>
                    <div className="font-mono font-bold text-zinc-950 dark:text-white">
                      {formatLKR(line.line_total)}
                    </div>
                  </div>
                ))
              )}

              <div className="pt-2 flex items-center justify-between text-sm font-bold text-zinc-950 dark:text-white">
                <span>Total Amount</span>
                <span className="font-mono text-emerald-600 dark:text-emerald-400">
                  {formatLKR(inspectedSale.totalAmountNum)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
