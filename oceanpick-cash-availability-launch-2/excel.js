/* Oceanpick Cash Availability — Excel export in the "Payables by 13-week line" layout (ExcelJS).
   Sheets: Summary · Daily Cash Balance · Fixed Payments · Expected Receipts · Flat list · Pre-Receipt Balances.
   Inputs are values (blue), everything derived is a formula, so the workbook recalculates if someone edits it. */
(function (root) {
  'use strict';
  const L = root.CALogic || (typeof require === 'function' ? require('./logic.js') : null);
  const NAVY = 'FF12304A', TEAL = 'FF0B5D63', BLUE_IN = 'FF0000FF', INFILL = 'FFFFFFE5', HEADFILL = 'FFDDEBF7', ORANGE = 'FFFCE4D6', YELLOW = 'FFFFF2CC', RED = 'FFFFC7CE';
  const MONEY = '#,##0;[Red]-#,##0', MONEY2 = '#,##0.00;[Red]-#,##0.00', DATE = 'd-mmm-yyyy';
  const dt = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const colL = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  function head(ws, row, labels, fill) { labels.forEach((t, i) => { const c = ws.getCell(row, i + 1); c.value = t; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill || NAVY } }; c.alignment = { wrapText: true, vertical: 'middle' }; }); ws.getRow(row).height = 30; }
  const inp = c => { c.font = { color: { argb: BLUE_IN } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: INFILL } }; };
  const title = (ws, t, note) => { ws.getCell('A1').value = t; ws.getCell('A1').font = { bold: true, size: 14, color: { argb: TEAL } }; if (note) { ws.getCell('A2').value = note; ws.getCell('A2').font = { italic: true, color: { argb: 'FF595959' } }; } };

  function build(ExcelJS, S, C, opt) {
    const o = opt || {}; const deptName = o.deptName || (x => x); const lineName = o.lineName || (x => x);
    const st = S.settings; const wb = new ExcelJS.Workbook(); wb.creator = 'Oceanpick Cash Availability'; wb.created = new Date();
    const sum = wb.addWorksheet('Summary'), dcb = wb.addWorksheet('Daily Cash Balance'), fx = wb.addWorksheet('Fixed Payments'), rc = wb.addWorksheet('Expected Receipts'), fl = wb.addWorksheet('Flat list'), pre = wb.addWorksheet('Pre-Receipt Balances');

    // ---- Expected Receipts
    title(rc, 'Expected Receipts', 'Kept by Commercial. Amount (USD) = Amount ÷ LKR rate for LKR. Counted = Y adds it to the daily balance.');
    head(rc, 4, ['Date', 'Customer / source', 'What for', 'Confidence', 'Currency', 'Amount', 'Amount (USD)', 'Counted (Y/N)', 'Last changed by']);
    const recs = [...(S.receipts || [])].sort((a, b) => (a.rdate || '9') < (b.rdate || '9') ? -1 : 1);
    const rcEnd = 4 + Math.max(recs.length, 1);
    recs.forEach((r, i) => { const R = 5 + i; const row = rc.getRow(R);
      row.getCell(1).value = L.isISO(r.rdate) ? dt(r.rdate) : null; row.getCell(2).value = r.source || null; row.getCell(3).value = r.description || null; row.getCell(4).value = r.confidence || null; row.getCell(5).value = r.currency || 'USD';
      row.getCell(6).value = +r.amount || 0; row.getCell(7).value = { formula: `IF(E${R}="LKR",F${R}/'Daily Cash Balance'!$C$7,F${R})` }; row.getCell(8).value = r.included === false ? 'N' : 'Y'; row.getCell(9).value = o.who ? o.who(r.updated_by) : null;
      [1, 2, 3, 4, 5, 6, 8].forEach(c => inp(row.getCell(c))); });
    rc.getCell(rcEnd + 1, 1).value = 'Total counted'; rc.getCell(rcEnd + 1, 1).font = { bold: true };
    rc.getCell(rcEnd + 1, 7).value = { formula: `SUMIFS(G5:G${rcEnd},H5:H${rcEnd},"Y")` }; rc.getCell(rcEnd + 1, 7).font = { bold: true };
    rc.getColumn(1).numFmt = DATE; rc.getColumn(6).numFmt = MONEY2; rc.getColumn(7).numFmt = MONEY;
    [12, 24, 30, 12, 9, 14, 14, 12, 18].forEach((w, i) => { rc.getColumn(i + 1).width = w; }); rc.views = [{ state: 'frozen', ySplit: 4 }];

    // ---- Fixed Payments
    const fixedOut = (S.fixed || []).filter(f => L.isISO(f.fdate) && (f.fdate < st.period_start || f.fdate > st.period_end));
    title(fx, 'Fixed Payments (USD)', 'Picked by Finance first. Blue cells are inputs; yellow = date or amount still needed. ' + (st.fixed_confirmed ? 'Confirmed by Finance.' : 'Not confirmed yet.') + (fixedOut.length ? ' ' + fixedOut.length + ' lines dated outside the period (e.g. later loan instalments) are not listed.' : ''));
    head(fx, 4, ['Date', 'Category', 'Description', 'Currency', 'Amount', 'Amount (USD)', 'Note', 'Counted']);
    const fixed = [...(S.fixed || [])].filter(f => !fixedOut.includes(f)).sort((a, b) => (a.fdate || '9') < (b.fdate || '9') ? -1 : 1);
    const fxEnd = 4 + Math.max(fixed.length, 1);
    fixed.forEach((f, i) => { const R = 5 + i; const row = fx.getRow(R);
      row.getCell(1).value = L.isISO(f.fdate) ? dt(f.fdate) : null; row.getCell(2).value = f.category || null; row.getCell(3).value = f.description || null; row.getCell(4).value = f.currency || 'USD';
      row.getCell(5).value = f.amount == null ? null : +f.amount; row.getCell(6).value = { formula: `IF(D${R}="LKR",N(E${R})/'Daily Cash Balance'!$C$7,N(E${R}))` }; row.getCell(7).value = f.note || null;
      row.getCell(8).value = { formula: `IF(AND(ISNUMBER(A${R}),A${R}>='Daily Cash Balance'!$C$5,A${R}<='Daily Cash Balance'!$C$6,A${R}<='Daily Cash Balance'!$C$3),"Y","N")` };
      [1, 2, 3, 4, 5, 7].forEach(c => inp(row.getCell(c)));
      if (!L.isISO(f.fdate)) row.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW } };
      if (!(+f.amount)) row.getCell(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW } }; });
    fx.getCell(fxEnd + 1, 1).value = 'Total'; fx.getCell(fxEnd + 1, 1).font = { bold: true };
    fx.getCell(fxEnd + 1, 6).value = { formula: `SUM(F5:F${fxEnd})` }; fx.getCell(fxEnd + 1, 6).font = { bold: true };
    fx.getCell(fxEnd + 2, 1).value = 'Counted in the cash balance (Y)'; fx.getCell(fxEnd + 2, 1).font = { bold: true };
    fx.getCell(fxEnd + 2, 6).value = { formula: `SUMIFS(F5:F${fxEnd},H5:H${fxEnd},"Y")` }; fx.getCell(fxEnd + 2, 6).font = { bold: true }; fx.getCell(fxEnd + 2, 6).numFmt = MONEY;
    fx.getColumn(1).numFmt = DATE; fx.getColumn(5).numFmt = MONEY2; fx.getColumn(6).numFmt = MONEY;
    [12, 26, 32, 9, 14, 14, 24, 9].forEach((w, i) => { fx.getColumn(i + 1).width = w; }); fx.views = [{ state: 'frozen', ySplit: 4 }];

    // ---- Flat list
    const paidFx = L.fixedPaid(S);   // suppliers paid through Fixed payments: marked, not to be planned here
    const sups = [...(S.suppliers || [])].filter(x => +x.total_usd > 0.005 || (S.payments || []).some(p => p.supplier_id === x.id) || x.manual)
      .sort((a, b) => ((S.lineMap[a.line_id] || {}).sort || 99) - ((S.lineMap[b.line_id] || {}).sort || 99) || (a.sort || 0) - (b.sort || 0));
    const dates = [...new Set((S.payments || []).map(p => p.pay_date).filter(L.isISO).concat(L.payRounds(S).map(r => r.date)))].sort();
    const fixedCols = ['Division', '13-week line', 'Category', 'Vendor No.', 'Supplier', 'Critical rank', 'Currencies', 'USD (incl. other ccy, USD)', 'of which USD', 'EURO in USD', 'GBP in USD', 'LKR (in LKR)', 'Total in USD', 'Avg monthly purchases (USD eq.)', 'Outstanding months'];
    const D0 = fixedCols.length + 1, DN = D0 + Math.max(dates.length, 1) - 1; const cPl = DN + 1, cLeft = DN + 2, cA = DN + 3;
    title(fl, 'Supplier payments by 13-week line', 'One column per payment date (USD). Planned total and Left to pay are formulas. Payables as at ' + (st.payables_as_at || '—') + '.');
    head(fl, 3, [...fixedCols.map(h => h === 'Division' ? 'Responsible division' : h), ...(dates.length ? dates.map(() => '') : ['']), 'Planned payments total (USD eq.)', 'Left to pay (USD eq.)', '1–30 d (USD eq.)', '31–61 d (USD eq.)', '62–92 d (USD eq.)', '93–122 d (USD eq.)', 'Over 122 d (USD eq.)', 'Over 92 d share']);
    dates.forEach((d, i) => { const c = fl.getCell(3, D0 + i); c.value = dt(d); c.numFmt = 'd-mmm'; });
    const payMap = {}; (S.payments || []).forEach(p => { payMap[p.supplier_id + '|' + p.pay_date] = (payMap[p.supplier_id + '|' + p.pay_date] || 0) + (+p.amount_usd || 0); });
    const flEnd = 3 + Math.max(sups.length, 1);
    sups.forEach((x, i) => { const R = 4 + i; const row = fl.getRow(R);
      const vals = [deptName(L.supplierDept(x, S.lineMap)), lineName(x.line_id), x.category, x.id, paidFx[x.id] ? x.name + ' — paid as fixed (' + paidFx[x.id].map(m => m.description).join(', ') + ')' : x.name, x.critical_rank || null, x.currencies, +x.usd_incl || 0, +x.usd_only || 0, +x.eur_usd || 0, +x.gbp_usd || 0, +x.lkr || 0, +x.total_usd || 0, +x.avg_monthly_usd || 0];
      vals.forEach((v, j) => { row.getCell(j + 1).value = v == null ? null : v; });
      row.getCell(15).value = { formula: `IFERROR(M${R}/N${R},"")` };
      dates.forEach((d, j) => { const v = payMap[x.id + '|' + d]; const c = row.getCell(D0 + j); c.value = v ? v : null; inp(c); });
      row.getCell(cPl).value = { formula: `SUM(${colL(D0)}${R}:${colL(DN)}${R})` }; row.getCell(cLeft).value = { formula: `M${R}-${colL(cPl)}${R}` };
      [x.age1, x.age2, x.age3, x.age4, x.age5].forEach((v, j) => { row.getCell(cA + j).value = +v || 0; });
      row.getCell(cA + 5).value = { formula: `IFERROR((${colL(cA + 3)}${R}+${colL(cA + 4)}${R})/SUM(${colL(cA)}${R}:${colL(cA + 4)}${R}),0)` }; });
    const TR = flEnd + 1; fl.getCell(TR, 5).value = 'Total'; fl.getCell(TR, 5).font = { bold: true };
    [8, 9, 10, 11, 12, 13, 14].concat(dates.map((_, j) => D0 + j)).concat([cPl, cLeft, cA, cA + 1, cA + 2, cA + 3, cA + 4]).forEach(c => { const cell = fl.getCell(TR, c); cell.value = { formula: `SUM(${colL(c)}4:${colL(c)}${flEnd})` }; cell.font = { bold: true }; });
    for (let c = 8; c <= cA + 4; c++) if (c !== 15) fl.getColumn(c).numFmt = MONEY; fl.getColumn(12).numFmt = MONEY2; fl.getColumn(15).numFmt = '0.0'; fl.getColumn(cA + 5).numFmt = '0%';
    [16, 30, 24, 14, 40, 8, 10, 14, 12, 11, 11, 15, 14, 14, 11].forEach((w, i) => { fl.getColumn(i + 1).width = w; }); for (let c = D0; c <= DN; c++) fl.getColumn(c).width = 12; [cPl, cLeft].forEach(c => { fl.getColumn(c).width = 16; });
    fl.views = [{ state: 'frozen', xSplit: 5, ySplit: 3 }]; fl.autoFilter = { from: { row: 3, column: 1 }, to: { row: flEnd, column: cA + 5 } };

    // ---- Daily Cash Balance
    const days = C.rows.map(r => r.d); const D1 = 10, DL = D1 + days.length - 1; const preDays = new Set(C.pre.map(p => p.asAt));
    title(dcb, `Daily Cash Balance — ${L.fmtDate(C.T.start || st.period_start, true)} to ${L.fmtDate(st.period_end, true)} (USD)`, 'Opening bank balance + Receipts (Expected Receipts) − Fixed Payments due up to the date in C3 − Planned supplier payments (Flat list date columns). Enter the opening balance in C4.');
    dcb.getCell('A3').value = C.T.fixCut ? 'Fixed payments counted up to (next ' + C.T.fixDays + ' days)' : 'Fixed payments counted up to';
    dcb.getCell('C3').value = dt(C.T.fixCut || st.period_end); dcb.getCell('C3').numFmt = DATE; inp(dcb.getCell('C3'));
    [['A4', C.T.asAt ? 'Opening bank balance (USD) as at ' + L.fmtDate(C.T.asAt, true) : 'Opening bank balance (USD)'], ['A5', C.T.start !== st.period_start ? 'Projection starts (day after the balance date)' : 'Period start'], ['A6', 'Period end'], ['A7', 'LKR per USD'], ['E3', 'Supplier payments not scheduled in period'], ['E4', 'Lowest closing balance'], ['E5', 'Date of lowest balance'], ['E6', 'Receipts not scheduled in period'], ['E7', 'Fixed payments not counted (later, or outside the period)']].forEach(([a, t]) => { dcb.getCell(a).value = t; });
    dcb.getCell('C4').value = +st.opening_balance || 0; inp(dcb.getCell('C4')); dcb.getCell('C4').numFmt = MONEY;
    dcb.getCell('C5').value = dt(C.T.start || st.period_start); dcb.getCell('C5').numFmt = DATE; inp(dcb.getCell('C5'));
    dcb.getCell('C6').value = { formula: `MAX(A${D1}:A${DL})` }; dcb.getCell('C6').numFmt = DATE;
    dcb.getCell('C7').value = +st.fx_lkr || 0; inp(dcb.getCell('C7')); dcb.getCell('C7').numFmt = '0.00';
    dcb.getCell('H3').value = { formula: `'Flat list'!${colL(cPl)}${TR}-F${DL + 1}` };
    dcb.getCell('H4').value = { formula: `MIN(I${D1}:I${DL})` }; dcb.getCell('H5').value = { formula: `INDEX(A${D1}:A${DL},MATCH(H4,I${D1}:I${DL},0))` }; dcb.getCell('H5').numFmt = DATE;
    dcb.getCell('H6').value = { formula: `'Expected Receipts'!G${rcEnd + 1}-D${DL + 1}` }; dcb.getCell('H7').value = { formula: `'Fixed Payments'!F${fxEnd + 1}-E${DL + 1}` };
    ['H3', 'H4', 'H6', 'H7'].forEach(a => { dcb.getCell(a).numFmt = MONEY; dcb.getCell(a).font = { bold: true }; });
    dcb.getCell('A8').value = 'Orange = balance just before a receipt (previous day\'s closing). Red = below zero.'; dcb.getCell('A8').font = { italic: true, color: { argb: 'FF595959' } };
    head(dcb, 9, ['Date', 'Day', 'Opening balance', 'Receipts', 'Fixed payments', 'Supplier payments', 'Total payments', 'Net cash flow', 'Closing balance']);
    const flDates = `'Flat list'!$${colL(D0)}$3:$${colL(DN)}$3`, flGrid = `'Flat list'!$${colL(D0)}$4:$${colL(DN)}$${flEnd}`;
    days.forEach((d, i) => { const R = D1 + i; const row = dcb.getRow(R);
      row.getCell(1).value = i === 0 ? { formula: 'C5' } : { formula: `A${R - 1}+1` }; row.getCell(1).numFmt = DATE;
      row.getCell(2).value = { formula: `TEXT(A${R},"ddd")` };
      row.getCell(3).value = i === 0 ? { formula: '$C$4' } : { formula: `I${R - 1}` };
      row.getCell(4).value = { formula: `SUMIFS('Expected Receipts'!$G$5:$G$${rcEnd},'Expected Receipts'!$A$5:$A$${rcEnd},A${R},'Expected Receipts'!$H$5:$H$${rcEnd},"Y")` };
      row.getCell(5).value = { formula: `IF(A${R}<=$C$3,SUMIFS('Fixed Payments'!$F$5:$F$${fxEnd},'Fixed Payments'!$A$5:$A$${fxEnd},A${R}),0)` };
      row.getCell(6).value = dates.length ? { formula: `IFERROR(SUM(INDEX(${flGrid},0,MATCH(A${R},${flDates},0))),0)` } : 0;
      row.getCell(7).value = { formula: `E${R}+F${R}` }; row.getCell(8).value = { formula: `D${R}-G${R}` }; row.getCell(9).value = { formula: `C${R}+H${R}` };
      for (let c = 3; c <= 9; c++) row.getCell(c).numFmt = MONEY;
      if (preDays.has(d)) row.getCell(9).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ORANGE } }; });
    const FR = DL + 1; dcb.getCell(FR, 1).value = 'Total'; dcb.getCell(FR, 1).font = { bold: true };
    dcb.getCell(FR, 3).value = { formula: `C${D1}` }; [4, 5, 6, 7, 8].forEach(c => { dcb.getCell(FR, c).value = { formula: `SUM(${colL(c)}${D1}:${colL(c)}${DL})` }; }); dcb.getCell(FR, 9).value = { formula: `I${DL}` };
    for (let c = 1; c <= 9; c++) { const cell = dcb.getCell(FR, c); cell.font = { bold: true }; if (c > 2) cell.numFmt = MONEY; cell.border = { top: { style: 'thin' } }; }
    dcb.addConditionalFormatting({ ref: `I${D1}:I${DL}`, rules: [{ type: 'cellIs', operator: 'lessThan', formulae: ['0'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: RED } }, font: { color: { argb: 'FF9C0006' } } } }] });
    [13, 7, 16, 14, 14, 16, 15, 15, 16].forEach((w, i) => { dcb.getColumn(i + 1).width = w; }); dcb.getColumn(5).width = 38; dcb.views = [{ state: 'frozen', ySplit: 9 }];

    // ---- Pre-Receipt Balances
    title(pre, 'Cash Balance Just Before Each Receipt (USD)', 'From Daily Cash Balance — one row per day with receipts. Balance = closing balance the day before the receipt.');
    head(pre, 4, ['Receipt date', 'Balance as at (day before)', 'Cash balance before receipt', 'Receipts on the day', 'Balance after receipts']);
    C.pre.forEach((p, i) => { const R = 5 + i; const row = pre.getRow(R); row.getCell(1).value = dt(p.d); row.getCell(2).value = { formula: `A${R}-1` };
      row.getCell(3).value = { formula: `INDEX('Daily Cash Balance'!$C$${D1}:$C$${DL},MATCH(A${R},'Daily Cash Balance'!$A$${D1}:$A$${DL},0))` };
      row.getCell(4).value = { formula: `INDEX('Daily Cash Balance'!$D$${D1}:$D$${DL},MATCH(A${R},'Daily Cash Balance'!$A$${D1}:$A$${DL},0))` }; row.getCell(5).value = { formula: `C${R}+D${R}` }; });
    pre.getColumn(1).numFmt = DATE; pre.getColumn(2).numFmt = DATE; [3, 4, 5].forEach(c => { pre.getColumn(c).numFmt = MONEY; }); [14, 22, 24, 20, 22].forEach((w, i) => { pre.getColumn(i + 1).width = w; });

    // ---- Summary
    title(sum, 'Cash availability — summary', `Period ${L.fmtDate(st.period_start, true)} – ${L.fmtDate(st.period_end, true)} · prepared ${new Date().toISOString().slice(0, 10)} · fixed payments ${st.fixed_confirmed ? 'confirmed by Finance' : 'NOT confirmed yet'}`);
    const K = [['Opening bank balance', `'Daily Cash Balance'!C4`], ['+ Expected receipts', `'Daily Cash Balance'!D${FR}`], ['− Fixed payments', `'Daily Cash Balance'!E${FR}`], ['− Supplier payments', `'Daily Cash Balance'!F${FR}`], ['= Closing balance', `'Daily Cash Balance'!I${FR}`], ['Lowest closing balance', `'Daily Cash Balance'!H4`], ['Date of lowest balance', `'Daily Cash Balance'!H5`]];
    head(sum, 4, ['Cash position', '', 'USD']);
    K.forEach(([t, f], i) => { const R = 5 + i; sum.getCell(R, 1).value = t; sum.getCell(R, 3).value = { formula: f }; sum.getCell(R, 3).numFmt = i === 6 ? DATE : MONEY; if (i === 4) { sum.getCell(R, 1).font = { bold: true }; sum.getCell(R, 3).font = { bold: true }; } });
    const lines = [...(S.lines || [])].sort((a, b) => (a.sort || 0) - (b.sort || 0)); const LR = 14;
    head(sum, LR, ['13-week line', 'Default division', 'Outstanding (USD)', 'Planned (USD)', 'Left to pay (USD)', 'Suppliers']);
    lines.forEach((l, i) => { const R = LR + 1 + i; const ln = lineName(l.id); sum.getCell(R, 1).value = ln; sum.getCell(R, 2).value = deptName(l.department_id);
      sum.getCell(R, 3).value = { formula: `SUMIFS('Flat list'!$M$4:$M$${flEnd},'Flat list'!$B$4:$B$${flEnd},A${R})` };
      sum.getCell(R, 4).value = { formula: `SUMIFS('Flat list'!$${colL(cPl)}$4:$${colL(cPl)}$${flEnd},'Flat list'!$B$4:$B$${flEnd},A${R})` };
      sum.getCell(R, 5).value = { formula: `C${R}-D${R}` }; sum.getCell(R, 6).value = { formula: `COUNTIFS('Flat list'!$B$4:$B$${flEnd},A${R})` }; [3, 4, 5].forEach(c => { sum.getCell(R, c).numFmt = MONEY; }); });
    const LT = LR + 1 + lines.length; sum.getCell(LT, 1).value = 'Total'; [3, 4, 5, 6].forEach(c => { sum.getCell(LT, c).value = { formula: `SUM(${colL(c)}${LR + 1}:${colL(c)}${LT - 1})` }; sum.getCell(LT, c).numFmt = c === 6 ? '0' : MONEY; sum.getCell(LT, c).font = { bold: true }; }); sum.getCell(LT, 1).font = { bold: true };
    // by responsible division (Flat list column A)
    const divs = [...new Set(sups.map(s0 => deptName(L.supplierDept(s0, S.lineMap))))]; const DR = LT + 3;
    head(sum, DR, ['Responsible division', '', 'Outstanding (USD)', 'Planned (USD)', 'Left to pay (USD)', 'Suppliers']);
    divs.forEach((dn, i) => { const R = DR + 1 + i; sum.getCell(R, 1).value = dn;
      sum.getCell(R, 3).value = { formula: `SUMIFS('Flat list'!$M$4:$M$${flEnd},'Flat list'!$A$4:$A$${flEnd},A${R})` };
      sum.getCell(R, 4).value = { formula: `SUMIFS('Flat list'!$${colL(cPl)}$4:$${colL(cPl)}$${flEnd},'Flat list'!$A$4:$A$${flEnd},A${R})` };
      sum.getCell(R, 5).value = { formula: `C${R}-D${R}` }; sum.getCell(R, 6).value = { formula: `COUNTIFS('Flat list'!$A$4:$A$${flEnd},A${R})` }; [3, 4, 5].forEach(c => { sum.getCell(R, c).numFmt = MONEY; }); });
    const DT = DR + 1 + divs.length; sum.getCell(DT, 1).value = 'Total'; sum.getCell(DT, 1).font = { bold: true };
    [3, 4, 5, 6].forEach(c => { sum.getCell(DT, c).value = { formula: `SUM(${colL(c)}${DR + 1}:${colL(c)}${DT - 1})` }; sum.getCell(DT, c).numFmt = c === 6 ? '0' : MONEY; sum.getCell(DT, c).font = { bold: true }; });
    [34, 18, 18, 16, 18, 10].forEach((w, i) => { sum.getColumn(i + 1).width = w; });
    return wb;
  }

  // Fixed payments for a chosen date range: one sheet of lines (USD by formula off the LKR rate cell, filters on the header)
  // and a summary by category and by month (SUMIFS on the lines). opt: { from, to, undated, label, status(f), apName(f), who(f) }
  function buildFixed(ExcelJS, S, rows, opt) {
    const o = opt || {}; const st = S.settings || {}; const wb = new ExcelJS.Workbook(); wb.creator = 'Oceanpick Cash Availability'; wb.created = new Date();
    const ws = wb.addWorksheet('Fixed payments'), sm = wb.addWorksheet('Summary');
    const lines = [...rows].sort((a, b) => (a.fdate || '9999') < (b.fdate || '9999') ? -1 : (a.fdate || '9999') > (b.fdate || '9999') ? 1 : (a.description || '').localeCompare(b.description || ''));
    title(ws, 'Fixed payments — ' + (o.label || ((o.from ? L.fmtDate(o.from, true) : 'start') + ' to ' + (o.to ? L.fmtDate(o.to, true) : 'end'))), 'Prepared ' + L.fmtDate(new Date().toISOString().slice(0, 10), true) + ' from Cash availability' + (o.note ? ' · ' + o.note : '') + '. Blue cells are inputs; USD recalculates from the LKR rate in C3.');
    ws.getCell('A3').value = 'LKR per USD'; ws.getCell('C3').value = +st.fx_lkr || 0; inp(ws.getCell('C3')); ws.getCell('C3').numFmt = '0.00';
    const H = 5, R0 = H + 1, RN = H + Math.max(lines.length, 1);
    head(ws, H, ['Date', 'Day', 'Category', 'Description', 'Currency', 'Amount', 'Amount (USD)', 'Status', 'Pays AP supplier', 'Note', 'Last changed by']);
    lines.forEach((f, i) => { const R = R0 + i; const row = ws.getRow(R);
      row.getCell(1).value = L.isISO(f.fdate) ? dt(f.fdate) : null; row.getCell(2).value = L.isISO(f.fdate) ? { formula: `TEXT(A${R},"ddd")` } : null;
      row.getCell(3).value = f.category || null; row.getCell(4).value = f.description || null; row.getCell(5).value = f.currency || 'USD';
      row.getCell(6).value = +f.amount ? +f.amount : null; row.getCell(7).value = { formula: `IF(E${R}="LKR",N(F${R})/$C$3,N(F${R}))` };
      row.getCell(8).value = o.status ? o.status(f) : null; row.getCell(9).value = o.apName ? o.apName(f) || null : null; row.getCell(10).value = f.note || null; row.getCell(11).value = o.who ? o.who(f) || null : null;
      [1, 3, 4, 5, 6, 10].forEach(c => inp(row.getCell(c)));
      if (!L.isISO(f.fdate)) row.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW } };
      if (!(+f.amount)) row.getCell(6).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW } }; });
    const T = RN + 1; const tot = (r, label, f, fmt) => { ws.getCell(r, 4).value = label; ws.getCell(r, 4).font = { bold: true }; ws.getCell(r, 7).value = { formula: f }; ws.getCell(r, 7).numFmt = fmt || MONEY; ws.getCell(r, 7).font = { bold: true }; };
    tot(T, 'Total (USD)', `SUM(G${R0}:G${RN})`);
    ws.getCell(T + 1, 4).value = 'of which in LKR (LKR amount)'; ws.getCell(T + 1, 6).value = { formula: `SUMIFS(F${R0}:F${RN},E${R0}:E${RN},"LKR")` }; ws.getCell(T + 1, 6).numFmt = MONEY2;
    ws.getCell(T + 2, 4).value = 'of which in USD (USD amount)'; ws.getCell(T + 2, 6).value = { formula: `SUMIFS(F${R0}:F${RN},E${R0}:E${RN},"USD")` }; ws.getCell(T + 2, 6).numFmt = MONEY2;
    tot(T + 3, 'Counted in the cash balance (USD)', `SUMIFS(G${R0}:G${RN},H${R0}:H${RN},"Counted")`);
    ws.getColumn(1).numFmt = DATE; ws.getColumn(6).numFmt = MONEY2; ws.getColumn(7).numFmt = MONEY;
    [12, 6, 20, 44, 9, 15, 15, 26, 30, 36, 18].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    ws.views = [{ state: 'frozen', ySplit: H }]; ws.autoFilter = { from: { row: H, column: 1 }, to: { row: RN, column: 11 } };
    // Summary: by category and by month
    title(sm, 'Fixed payments — summary', 'By category and by month, in USD, from the Fixed payments sheet (formulas).');
    const LN = `'Fixed payments'!`; const cats = [...new Set(lines.map(f => f.category || 'Other fixed'))].sort();
    head(sm, 4, ['Category', 'Lines', 'USD']);
    cats.forEach((k, i) => { const R = 5 + i; sm.getCell(R, 1).value = k; sm.getCell(R, 2).value = { formula: `COUNTIFS(${LN}$C$${R0}:$C$${RN},A${R})` }; sm.getCell(R, 3).value = { formula: `SUMIFS(${LN}$G$${R0}:$G$${RN},${LN}$C$${R0}:$C$${RN},A${R})` }; sm.getCell(R, 3).numFmt = MONEY; });
    const CT = 5 + cats.length; sm.getCell(CT, 1).value = 'Total'; sm.getCell(CT, 1).font = { bold: true };
    sm.getCell(CT, 2).value = { formula: `SUM(B5:B${CT - 1})` }; sm.getCell(CT, 3).value = { formula: `SUM(C5:C${CT - 1})` }; sm.getCell(CT, 3).numFmt = MONEY; sm.getCell(CT, 3).font = { bold: true };
    const dated = lines.filter(f => L.isISO(f.fdate)).map(f => f.fdate).sort(); const months = dated.length ? L.monthsInRange(dated[0], dated[dated.length - 1]) : [];
    const M0 = CT + 3; head(sm, M0, ['Month', 'From', 'To', 'Lines', 'USD']);
    months.forEach((m, i) => { const R = M0 + 1 + i; sm.getCell(R, 1).value = m.label; sm.getCell(R, 2).value = dt(m.key + '-01'); sm.getCell(R, 3).value = { formula: `EOMONTH(B${R},0)` };
      sm.getCell(R, 4).value = { formula: `COUNTIFS(${LN}$A$${R0}:$A$${RN},">="&B${R},${LN}$A$${R0}:$A$${RN},"<="&C${R})` };
      sm.getCell(R, 5).value = { formula: `SUMIFS(${LN}$G$${R0}:$G$${RN},${LN}$A$${R0}:$A$${RN},">="&B${R},${LN}$A$${R0}:$A$${RN},"<="&C${R})` }; sm.getCell(R, 5).numFmt = MONEY;
      sm.getCell(R, 2).numFmt = DATE; sm.getCell(R, 3).numFmt = DATE; });
    const MT = M0 + 1 + months.length; sm.getCell(MT, 1).value = 'Total dated'; sm.getCell(MT, 1).font = { bold: true };
    sm.getCell(MT, 4).value = months.length ? { formula: `SUM(D${M0 + 1}:D${MT - 1})` } : 0; sm.getCell(MT, 5).value = months.length ? { formula: `SUM(E${M0 + 1}:E${MT - 1})` } : 0; sm.getCell(MT, 5).numFmt = MONEY; sm.getCell(MT, 5).font = { bold: true };
    if (lines.some(f => !L.isISO(f.fdate))) { sm.getCell(MT + 1, 1).value = 'No date'; sm.getCell(MT + 1, 4).value = { formula: `COUNTBLANK(${LN}A${R0}:A${RN})` }; sm.getCell(MT + 1, 5).value = { formula: `C${CT}-E${MT}` }; sm.getCell(MT + 1, 5).numFmt = MONEY; }
    [30, 12, 14, 10, 16].forEach((w, i) => { sm.getColumn(i + 1).width = w; });
    return wb;
  }

  // Cash movements of one or more days: a sheet per day (position, receipts, fixed payments, supplier payments; totals and
  // closing by formula, USD of LKR lines off the rate cell) and, for several days, an index sheet linking to each.
  const dayName = d => L.fmtDate(d, true);
  function buildDays(ExcelJS, S, days, opt) {
    const o = opt || {}; const st = S.settings || {}; const wb = new ExcelJS.Workbook(); wb.creator = 'Oceanpick Cash Availability'; wb.created = new Date();
    const deptName = o.deptName || (x => x || ''); const lineName = o.lineName || (x => x || ''); const apName = o.apName || (() => '');
    let ix = null; if (days.length > 1) { ix = wb.addWorksheet('Index'); }
    const ref = {};
    days.forEach(D => {
      const ws = wb.addWorksheet(dayName(D.d)); const r0 = D.row || { open: 0, close: 0, avail: null };
      title(ws, 'Cash movements — ' + L.dow(D.d) + ' ' + dayName(D.d), 'From Cash availability, prepared ' + L.fmtDate(new Date().toISOString().slice(0, 10), true) + (D.cut ? ' · fixed payments counted up to ' + dayName(D.cut) : '') + '. USD of LKR lines uses the rate in C3.');
      ws.getCell('A3').value = 'LKR per USD'; ws.getCell('C3').value = +st.fx_lkr || 0; inp(ws.getCell('C3')); ws.getCell('C3').numFmt = '0.00';
      // sections first, so the position block can point at their totals
      let R = 13; const sec = (label, cols, items, fill) => { ws.getCell(R, 1).value = label; ws.getCell(R, 1).font = { bold: true, size: 12, color: { argb: TEAL } }; R++;
        head(ws, R, cols.map(c => c[0])); const h = R; R++; const a = R;
        items.forEach(it => { cols.forEach((c, k) => { const cell = ws.getCell(R, k + 1); const v = c[1](it, R); cell.value = v; if (c[2]) cell.numFmt = c[2]; }); R++; });
        if (!items.length) { ws.getCell(R, 1).value = 'None'; ws.getCell(R, 1).font = { italic: true, color: { argb: 'FF808080' } }; R++; }
        const b = R - 1; return { h, a, b: Math.max(a, b), n: items.length, totRow: R++ }; };
      const usdF = (curCol, amtCol) => (it, Rr) => ({ formula: `IF(${curCol}${Rr}="LKR",N(${amtCol}${Rr})/$C$3,N(${amtCol}${Rr}))` });
      const rc = sec('Receipts', [['Customer / source', x => x.source || null], ['What for', x => x.description || null], ['Confidence', x => x.confidence || 'Likely'], ['Currency', x => x.currency || 'USD'], ['Amount', x => +x.amount || null, MONEY2], ['Amount (USD)', usdF('D', 'E'), MONEY], ['Counted', x => x.counted ? 'Yes' : 'No']], D.receipts);
      const totIf = (s, usdCol, flagCol) => s.n ? { formula: `SUMIFS(${usdCol}${s.a}:${usdCol}${s.b},${flagCol}${s.a}:${flagCol}${s.b},"Yes")` } : 0;
      ws.getCell(rc.totRow, 5).value = 'Counted'; ws.getCell(rc.totRow, 6).value = totIf(rc, 'F', 'G'); R++;
      const fx = sec('Fixed payments', [['Category', x => x.category || null], ['Description', x => x.description || null], ['Currency', x => x.currency || 'USD'], ['Amount', x => +x.amount || null, MONEY2], ['Amount (USD)', usdF('C', 'D'), MONEY], ['Counted', x => x.counted ? 'Yes' : 'No'], ['Pays AP supplier', x => apName(x) || null], ['Note', x => x.note || null]], D.fixed);
      ws.getCell(fx.totRow, 4).value = 'Counted'; ws.getCell(fx.totRow, 5).value = totIf(fx, 'E', 'F'); R++;
      const py = sec('Supplier payments', [['Vendor no.', x => x.supplier_id], ['Supplier', x => x.name], ['Responsible division', x => deptName(x.dept) || null], ['13-week line', x => lineName(x.line_id) || null], ['Amount (USD)', x => x.usd, MONEY], ['Note', x => x.note || null]], D.payments);
      ws.getCell(py.totRow, 4).value = 'Total'; ws.getCell(py.totRow, 5).value = py.n ? { formula: `SUM(E${py.a}:E${py.b})` } : 0;
      [[rc.totRow, 6], [fx.totRow, 5], [py.totRow, 5]].forEach(([r, c]) => { ws.getCell(r, c).numFmt = MONEY; ws.getCell(r, c).font = { bold: true }; ws.getCell(r, c - 1).font = { bold: true }; });
      // position
      head(ws, 5, ['Position (USD)', '', 'Amount']);
      const P = [['Opening balance', +r0.open || 0], ['+ Receipts (counted)', { formula: `F${rc.totRow}` }], ['− Fixed payments (counted)', { formula: `E${fx.totRow}` }], ['− Supplier payments', { formula: `E${py.totRow}` }], ['= Closing balance', { formula: 'C6+C7-C8-C9' }], ['Available to pay from this day', r0.avail == null ? null : +r0.avail]];
      P.forEach(([l, v], i) => { ws.getCell(6 + i, 1).value = l; ws.getCell(6 + i, 3).value = v; ws.getCell(6 + i, 3).numFmt = MONEY; });
      inp(ws.getCell('C6')); ws.getCell('A10').font = { bold: true }; ws.getCell('C10').font = { bold: true };
      ws.getCell('A12').value = 'Opening and "available to pay" come from the app (available = the lowest closing balance from this day to the period end).'; ws.getCell('A12').font = { italic: true, color: { argb: 'FF808080' } };
      [26, 40, 22, 22, 16, 16, 30, 30].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
      ref[D.d] = { sheet: ws.name };
    });
    if (ix) {
      title(ix, 'Cash movements by day — ' + dayName(days[0].d) + ' to ' + dayName(days[days.length - 1].d), 'One sheet per day with receipts or payments. Click a date to open its sheet. Totals link to the day sheets.');
      head(ix, 4, ['Date', 'Day', 'Opening', 'Receipts', 'Fixed payments', 'Supplier payments', 'Closing', 'Available to pay']);
      days.forEach((D, i) => { const R = 5 + i; const q = `'${ref[D.d].sheet}'!`;
        ix.getCell(R, 1).value = { text: dayName(D.d), hyperlink: `#'${ref[D.d].sheet}'!A1` }; ix.getCell(R, 1).font = { color: { argb: TEAL }, underline: true };
        ix.getCell(R, 2).value = L.dow(D.d);
        [[3, 'C6'], [4, 'C7'], [5, 'C8'], [6, 'C9'], [7, 'C10'], [8, 'C11']].forEach(([c, a]) => { ix.getCell(R, c).value = { formula: `${q}${a}` }; ix.getCell(R, c).numFmt = MONEY; }); });
      const T = 5 + days.length; ix.getCell(T, 1).value = 'Total'; ix.getCell(T, 1).font = { bold: true };
      [4, 5, 6].forEach(c => { ix.getCell(T, c).value = { formula: `SUM(${colL(c)}5:${colL(c)}${T - 1})` }; ix.getCell(T, c).numFmt = MONEY; ix.getCell(T, c).font = { bold: true }; });
      [16, 8, 14, 14, 16, 18, 14, 18].forEach((w, i) => { ix.getColumn(i + 1).width = w; }); ix.views = [{ state: 'frozen', ySplit: 4 }];
    }
    return wb;
  }
  const api = { build, buildFixed, buildDays };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.CAExcel = api;
})(typeof self !== 'undefined' ? self : this);
