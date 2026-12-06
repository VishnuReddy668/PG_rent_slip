/**
 * receipt.js
 * Indian currency formatting, Indian Rupees amount-in-words converter,
 * date helpers, and 3 single-page A4 printable receipt designs.
 */
(function (global) {
  'use strict';

  var ONES = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen'
  ];

  var TENS = [
    '', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'
  ];

  var MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  var SHORT_MONTHS = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ];

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function twoDigitsToWords(num) {
    if (num === 0) return '';
    if (num < 20) return ONES[num];
    var ten = Math.floor(num / 10);
    var one = num % 10;
    return one > 0 ? TENS[ten] + '-' + ONES[one] : TENS[ten];
  }

  function threeDigitsToWords(num) {
    if (num === 0) return '';
    var hundred = Math.floor(num / 100);
    var rest = num % 100;
    var parts = [];
    if (hundred > 0) {
      parts.push(ONES[hundred] + ' Hundred');
    }
    if (rest > 0) {
      parts.push(twoDigitsToWords(rest));
    }
    return parts.join(' ');
  }

  function integerToIndianWords(n) {
    if (n === 0) return 'Zero';

    var parts = [];
    var crores = Math.floor(n / 10000000);
    n = n % 10000000;
    if (crores > 0) {
      var croreWords = crores >= 100 ? integerToIndianWords(crores) : twoDigitsToWords(crores);
      parts.push(croreWords + ' Crore');
    }

    var lakhs = Math.floor(n / 100000);
    n = n % 100000;
    if (lakhs > 0) {
      parts.push(twoDigitsToWords(lakhs) + ' Lakh');
    }

    var thousands = Math.floor(n / 1000);
    n = n % 1000;
    if (thousands > 0) {
      parts.push(twoDigitsToWords(thousands) + ' Thousand');
    }

    if (n > 0) {
      parts.push(threeDigitsToWords(n));
    }

    return parts.join(' ');
  }

  function amountToIndianWords(amount) {
    var num = Number(amount);
    if (!Number.isFinite(num) || num < 0) {
      return '';
    }

    var totalPaise = Math.round(num * 100);
    var rupees = Math.floor(totalPaise / 100);
    var paise = totalPaise % 100;

    var result = 'Rupees ' + integerToIndianWords(rupees);
    if (paise > 0) {
      result += ' and ' + twoDigitsToWords(paise) + ' Paise';
    }
    return result + ' Only';
  }

  function formatIndianCurrency(amount) {
    var num = Number(amount);
    if (!Number.isFinite(num)) num = 0;

    var isNegative = num < 0;
    var absPaise = Math.round(Math.abs(num) * 100);
    var rupees = Math.floor(absPaise / 100);
    var paise = absPaise % 100;

    var intStr = String(rupees);
    var formattedInt = intStr;
    if (intStr.length > 3) {
      var lastThree = intStr.slice(-3);
      var remaining = intStr.slice(0, -3);
      var grouped = remaining.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
      formattedInt = grouped + ',' + lastThree;
    }

    var paiseStr = String(paise).padStart(2, '0');
    return (isNegative ? '-' : '') + '₹' + formattedInt + '.' + paiseStr;
  }

  function formatDisplayDate(isoDate) {
    if (!isoDate) return '—';
    var match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate));
    if (!match) return escapeHtml(isoDate);
    var year = match[1];
    var monthIdx = parseInt(match[2], 10) - 1;
    var day = match[3];
    var monthLabel = SHORT_MONTHS[monthIdx] || match[2];
    return day + ' ' + monthLabel + ' ' + year;
  }

  function formatRentMonth(ym) {
    if (!ym) return '—';
    var match = /^(\d{4})-(\d{2})$/.exec(String(ym).trim());
    if (!match) return escapeHtml(ym);
    var year = match[1];
    var monthIdx = parseInt(match[2], 10) - 1;
    var monthLabel = MONTH_NAMES[monthIdx] || match[2];
    return monthLabel + ' ' + year;
  }

  function extractContext(receipt) {
    var pg = receipt.pgSnapshot || {};
    var tenant = receipt.tenantSnapshot || {};

    var amount = Number(receipt.amount) || 0;
    var actualRent = Number(receipt.actualRent) > 0
      ? Number(receipt.actualRent)
      : (Number(tenant.monthlyRent) > 0 ? Number(tenant.monthlyRent) : amount);
    var balanceAmount = receipt.balanceAmount !== undefined && Number.isFinite(Number(receipt.balanceAmount))
      ? Math.max(0, Number(receipt.balanceAmount))
      : Math.max(0, Number((actualRent - amount).toFixed(2)));

    var contactParts = [];
    if (pg.contactNumber) contactParts.push('Ph: ' + escapeHtml(pg.contactNumber));
    if (pg.email) contactParts.push('Email: ' + escapeHtml(pg.email));
    if (pg.gstin) contactParts.push('GSTIN: ' + escapeHtml(pg.gstin));

    return {
      pgName: pg.pgName || 'PG Accommodation',
      ownerName: pg.ownerName || 'Authorized Signatory',
      address: pg.address || '',
      contactNumber: pg.contactNumber || '',
      email: pg.email || '',
      gstin: pg.gstin || '',
      logoDataUrl: pg.logoDataUrl || '',
      contactLineHtml: contactParts.join(' &nbsp;|&nbsp; '),
      tenantName: tenant.name || 'Tenant',
      roomNumber: tenant.roomNumber || '—',
      mobileNumber: tenant.mobileNumber || '',
      receiptNo: receipt.receiptNumber || 'PREVIEW',
      paymentDateFormatted: formatDisplayDate(receipt.paymentDate),
      billingPeriod: receipt.billingPeriodLabel || formatRentMonth(receipt.rentMonth),
      actualRent: actualRent,
      actualRentFormatted: formatIndianCurrency(actualRent),
      amount: amount,
      amountFormatted: formatIndianCurrency(amount),
      balanceAmount: balanceAmount,
      balanceFormatted: formatIndianCurrency(balanceAmount),
      amountWords: receipt.amountInWords || amountToIndianWords(amount),
      paymentMethod: receipt.paymentMethod || '—',
      transactionId: receipt.transactionId || '',
      remarks: receipt.remarks || ''
    };
  }

  /* Design 1: Classic Card (Original layout with Balance Amount) */
  function renderClassicReceipt(c) {
    var logoHtml = c.logoDataUrl
      ? '<div class="rcp-logo-wrap"><img src="' + escapeHtml(c.logoDataUrl) + '" alt="PG Logo" class="rcp-logo"></div>'
      : '';
    var transactionRowHtml = c.transactionId
      ? '<tr><th>Transaction Ref / ID</th><td>' + escapeHtml(c.transactionId) + '</td></tr>'
      : '';
    var mobileRowHtml = c.mobileNumber
      ? '<tr><th>Tenant Mobile</th><td>' + escapeHtml(c.mobileNumber) + '</td></tr>'
      : '';
    var remarksBlockHtml = c.remarks
      ? '<div class="rcp-remarks"><strong>Remarks:</strong> ' + escapeHtml(c.remarks) + '</div>'
      : '';

    return [
      '<article class="receipt-sheet receipt-classic">',
      '  <div class="rcp-top-accent"></div>',
      '  <header class="rcp-header">',
      '    <div class="rcp-pg-block">',
      logoHtml,
      '      <div class="rcp-pg-info">',
      '        <h2 class="rcp-pg-name">' + escapeHtml(c.pgName) + '</h2>',
      c.address ? '        <p class="rcp-pg-address">' + escapeHtml(c.address).replace(/\n/g, '<br>') + '</p>' : '',
      c.contactLineHtml ? '        <p class="rcp-pg-contact">' + c.contactLineHtml + '</p>' : '',
      '      </div>',
      '    </div>',
      '    <div class="rcp-title-block">',
      '      <div class="rcp-doc-label">RENT RECEIPT</div>',
      '      <div class="rcp-meta-box">',
      '        <div><span>Receipt No.</span><strong>' + escapeHtml(c.receiptNo) + '</strong></div>',
      '        <div><span>Payment Date</span><strong>' + escapeHtml(c.paymentDateFormatted) + '</strong></div>',
      '      </div>',
      '    </div>',
      '  </header>',
      '  <div class="rcp-divider"></div>',
      '  <section class="rcp-acknowledgement">',
      '    <p>',
      '      Received with thanks from <strong>' + escapeHtml(c.tenantName) + '</strong>',
      '      (Room No. <strong>' + escapeHtml(c.roomNumber) + '</strong>) a sum of ',
      '      <strong>' + escapeHtml(c.amountFormatted) + '</strong> ',
      '      (<em>' + escapeHtml(c.amountWords) + '</em>) towards monthly PG accommodation rent for the billing period of ',
      '      <strong>' + escapeHtml(c.billingPeriod) + '</strong>.',
      '    </p>',
      '  </section>',
      '  <section class="rcp-details-grid">',
      '    <div class="rcp-detail-card">',
      '      <h3 class="rcp-section-heading">Tenant &amp; Stay Details</h3>',
      '      <table class="rcp-info-table">',
      '        <tr><th>Tenant Name</th><td>' + escapeHtml(c.tenantName) + '</td></tr>',
      '        <tr><th>Room Number</th><td>' + escapeHtml(c.roomNumber) + '</td></tr>',
      mobileRowHtml,
      '        <tr><th>Billing Period</th><td>' + escapeHtml(c.billingPeriod) + '</td></tr>',
      '      </table>',
      '    </div>',
      '    <div class="rcp-detail-card">',
      '      <h3 class="rcp-section-heading">Payment &amp; Balance Details</h3>',
      '      <table class="rcp-info-table">',
      '        <tr><th>Actual Rent</th><td>' + escapeHtml(c.actualRentFormatted) + '</td></tr>',
      '        <tr><th>Payment Method</th><td>' + escapeHtml(c.paymentMethod) + '</td></tr>',
      transactionRowHtml,
      '        <tr><th>Balance Amount</th><td class="' + (c.balanceAmount > 0 ? 'rcp-balance-due' : 'rcp-balance-clear') + '">' + escapeHtml(c.balanceFormatted) + '</td></tr>',
      '      </table>',
      '    </div>',
      '  </section>',
      '  <section class="rcp-amount-box">',
      '    <div class="rcp-amount-row">',
      '      <div>',
      '        <div class="rcp-amount-label">Total Amount Received (Balance: ' + escapeHtml(c.balanceFormatted) + ')</div>',
      '        <div class="rcp-amount-words">' + escapeHtml(c.amountWords) + '</div>',
      '      </div>',
      '      <div class="rcp-amount-figure">' + escapeHtml(c.amountFormatted) + '</div>',
      '    </div>',
      remarksBlockHtml,
      '  </section>',
      '  <footer class="rcp-footer">',
      '    <div class="rcp-terms">',
      '      <p class="rcp-note-title">Notes:</p>',
      '      <ul>',
      '        <li>This receipt acknowledges payment for the stated billing period only.</li>',
      '        <li>Please retain this receipt for personal and tax records.</li>',
      '      </ul>',
      '    </div>',
      '    <div class="rcp-signature-box">',
      '      <div class="rcp-signature-space"></div>',
      '      <div class="rcp-signature-line"></div>',
      '      <div class="rcp-signatory-name">' + escapeHtml(c.ownerName) + '</div>',
      '      <div class="rcp-signatory-role">Authorized Signatory &mdash; ' + escapeHtml(c.pgName) + '</div>',
      '    </div>',
      '  </footer>',
      '</article>'
    ].join('\n');
  }

  /* Design 2: Indian PG Receipt Book / Cash Voucher Style */
  function renderVoucherReceipt(c) {
    var logoHtml = c.logoDataUrl
      ? '<img src="' + escapeHtml(c.logoDataUrl) + '" alt="PG Logo" class="vch-logo">'
      : '';
    var methods = ['Cash', 'UPI', 'Bank Transfer', 'Other'];
    var modeChecks = methods.map(function (m) {
      var checked = c.paymentMethod === m;
      return '<span class="vch-mode-opt"><span class="vch-checkbox">' + (checked ? '✓' : '') + '</span> ' + escapeHtml(m) + '</span>';
    }).join('');

    return [
      '<article class="receipt-sheet receipt-voucher">',
      '  <div class="vch-frame">',
      '    <header class="vch-header">',
      '      <div class="vch-header-main">',
      logoHtml,
      '        <div>',
      '          <h2 class="vch-pg-name">' + escapeHtml(c.pgName) + '</h2>',
      c.address ? '          <p class="vch-pg-address">' + escapeHtml(c.address).replace(/\n/g, ', ') + '</p>' : '',
      c.contactLineHtml ? '          <p class="vch-pg-contact">' + c.contactLineHtml + '</p>' : '',
      '        </div>',
      '      </div>',
      '    </header>',
      '    <div class="vch-strip">',
      '      <div class="vch-strip-item"><span>No.</span> <strong>' + escapeHtml(c.receiptNo) + '</strong></div>',
      '      <div class="vch-strip-title">RENT RECEIPT</div>',
      '      <div class="vch-strip-item"><span>Date:</span> <strong>' + escapeHtml(c.paymentDateFormatted) + '</strong></div>',
      '    </div>',
      '    <div class="vch-lines">',
      '      <div class="vch-line-row">',
      '        <span class="vch-label">Received with thanks from Sri/Smt./Ms.</span>',
      '        <span class="vch-fill"><strong>' + escapeHtml(c.tenantName) + '</strong>' + (c.mobileNumber ? ' (Ph: ' + escapeHtml(c.mobileNumber) + ')' : '') + '</span>',
      '      </div>',
      '      <div class="vch-line-row vch-line-split">',
      '        <div class="vch-split-left"><span class="vch-label">Room / Bed No.</span><span class="vch-fill"><strong>' + escapeHtml(c.roomNumber) + '</strong></span></div>',
      '        <div class="vch-split-right"><span class="vch-label">Towards Rent for Period</span><span class="vch-fill"><strong>' + escapeHtml(c.billingPeriod) + '</strong></span></div>',
      '      </div>',
      '      <div class="vch-line-row">',
      '        <span class="vch-label">A sum of Rupees (in words)</span>',
      '        <span class="vch-fill"><strong>' + escapeHtml(c.amountWords) + '</strong></span>',
      '      </div>',
      '    </div>',
      '    <table class="vch-ledger">',
      '      <thead>',
      '        <tr>',
      '          <th>Particulars</th>',
      '          <th class="text-right">Actual Rent</th>',
      '          <th class="text-right">Current Paying</th>',
      '          <th class="text-right">Balance Amount</th>',
      '        </tr>',
      '      </thead>',
      '      <tbody>',
      '        <tr>',
      '          <td>Monthly PG Accommodation Charges (' + escapeHtml(c.billingPeriod) + ')</td>',
      '          <td class="text-right mono-num">' + escapeHtml(c.actualRentFormatted) + '</td>',
      '          <td class="text-right mono-num"><strong>' + escapeHtml(c.amountFormatted) + '</strong></td>',
      '          <td class="text-right mono-num ' + (c.balanceAmount > 0 ? 'rcp-balance-due' : 'rcp-balance-clear') + '"><strong>' + escapeHtml(c.balanceFormatted) + '</strong></td>',
      '        </tr>',
      '      </tbody>',
      '    </table>',
      '    <div class="vch-payment-bar">',
      '      <div class="vch-modes"><span class="vch-label">Payment Mode:</span> ' + modeChecks + '</div>',
      c.transactionId ? '      <div class="vch-txn"><span class="vch-label">Ref / Transaction ID:</span> <strong>' + escapeHtml(c.transactionId) + '</strong></div>' : '',
      c.remarks ? '      <div class="vch-txn"><span class="vch-label">Remarks:</span> ' + escapeHtml(c.remarks) + '</div>' : '',
      '    </div>',
      '    <footer class="vch-footer">',
      '      <div class="vch-stamp-box">',
      '        <div class="vch-stamp-inner">₹1 Revenue<br>Stamp<br><span>(if Cash &gt; ₹5,000)</span></div>',
      '      </div>',
      '      <div class="vch-amount-pill">',
      '        <span>PAID</span>',
      '        <strong>' + escapeHtml(c.amountFormatted) + '</strong>',
      '      </div>',
      '      <div class="vch-sign-block">',
      '        <div class="vch-sign-space"></div>',
      '        <div class="vch-sign-line"></div>',
      '        <div class="vch-sign-name">' + escapeHtml(c.ownerName) + '</div>',
      '        <div class="vch-sign-sub">Owner / Authorized Signatory</div>',
      '      </div>',
      '    </footer>',
      '  </div>',
      '</article>'
    ].join('\n');
  }

  /* Design 3: Formal A4 Statement (Executive / HRA Ready) */
  function renderInvoiceReceipt(c) {
    var logoHtml = c.logoDataUrl
      ? '<img src="' + escapeHtml(c.logoDataUrl) + '" alt="PG Logo" class="inv-logo">'
      : '';

    return [
      '<article class="receipt-sheet receipt-invoice">',
      '  <header class="inv-header">',
      '    <div class="inv-brand">',
      logoHtml,
      '      <div>',
      '        <h2 class="inv-pg-name">' + escapeHtml(c.pgName) + '</h2>',
      c.address ? '        <p class="inv-pg-meta">' + escapeHtml(c.address).replace(/\n/g, '<br>') + '</p>' : '',
      c.contactLineHtml ? '        <p class="inv-pg-meta">' + c.contactLineHtml + '</p>' : '',
      '      </div>',
      '    </div>',
      '    <div class="inv-doc-box">',
      '      <div class="inv-doc-title">RENT RECEIPT</div>',
      '      <div class="inv-doc-row"><span>Receipt #</span><strong>' + escapeHtml(c.receiptNo) + '</strong></div>',
      '      <div class="inv-doc-row"><span>Date</span><strong>' + escapeHtml(c.paymentDateFormatted) + '</strong></div>',
      '      <div class="inv-doc-row"><span>Period</span><strong>' + escapeHtml(c.billingPeriod) + '</strong></div>',
      '    </div>',
      '  </header>',
      '  <div class="inv-parties">',
      '    <div class="inv-party-box">',
      '      <div class="inv-party-label">Received From (Tenant)</div>',
      '      <div class="inv-party-name">' + escapeHtml(c.tenantName) + '</div>',
      '      <div class="inv-party-detail">Room / Bed No.: <strong>' + escapeHtml(c.roomNumber) + '</strong></div>',
      c.mobileNumber ? '      <div class="inv-party-detail">Mobile: ' + escapeHtml(c.mobileNumber) + '</div>' : '',
      '    </div>',
      '    <div class="inv-party-box">',
      '      <div class="inv-party-label">Payment Information</div>',
      '      <div class="inv-party-detail">Mode: <strong>' + escapeHtml(c.paymentMethod) + '</strong></div>',
      c.transactionId ? '      <div class="inv-party-detail">Transaction Ref: <strong>' + escapeHtml(c.transactionId) + '</strong></div>' : '',
      '      <div class="inv-party-detail">Landlord / Owner: <strong>' + escapeHtml(c.ownerName) + '</strong></div>',
      '    </div>',
      '  </div>',
      '  <table class="inv-table">',
      '    <thead>',
      '      <tr>',
      '        <th>Description</th>',
      '        <th class="text-right">Actual Rent</th>',
      '        <th class="text-right">Amount Paid</th>',
      '        <th class="text-right">Balance Amount</th>',
      '      </tr>',
      '    </thead>',
      '    <tbody>',
      '      <tr>',
      '        <td>',
      '          <strong>PG Accommodation Rent &mdash; ' + escapeHtml(c.billingPeriod) + '</strong>',
      c.remarks ? '<div class="inv-item-sub">Remarks: ' + escapeHtml(c.remarks) + '</div>' : '',
      '        </td>',
      '        <td class="text-right mono-num">' + escapeHtml(c.actualRentFormatted) + '</td>',
      '        <td class="text-right mono-num"><strong>' + escapeHtml(c.amountFormatted) + '</strong></td>',
      '        <td class="text-right mono-num ' + (c.balanceAmount > 0 ? 'rcp-balance-due' : 'rcp-balance-clear') + '"><strong>' + escapeHtml(c.balanceFormatted) + '</strong></td>',
      '      </tr>',
      '    </tbody>',
      '  </table>',
      '  <div class="inv-totals-row">',
      '    <div class="inv-words-box">',
      '      <div class="inv-words-label">Amount Received in Words</div>',
      '      <div class="inv-words-text">' + escapeHtml(c.amountWords) + '</div>',
      '      <p class="inv-ack-note">Acknowledged receipt of the above payment towards PG accommodation rent for the specified period.</p>',
      '    </div>',
      '    <div class="inv-summary-box">',
      '      <div><span>Actual Rent</span><strong>' + escapeHtml(c.actualRentFormatted) + '</strong></div>',
      '      <div><span>Current Paid</span><strong>' + escapeHtml(c.amountFormatted) + '</strong></div>',
      '      <div class="inv-balance-row"><span>Balance Amount</span><strong class="' + (c.balanceAmount > 0 ? 'rcp-balance-due' : 'rcp-balance-clear') + '">' + escapeHtml(c.balanceFormatted) + '</strong></div>',
      '    </div>',
      '  </div>',
      '  <footer class="inv-footer">',
      '    <div class="inv-footer-note">Computer-generated PG rent receipt &bull; Retain for personal and HRA tax records.</div>',
      '    <div class="inv-sign-box">',
      '      <div class="inv-sign-space"></div>',
      '      <div class="inv-sign-line"></div>',
      '      <div class="inv-sign-name">' + escapeHtml(c.ownerName) + '</div>',
      '      <div class="inv-sign-role">Authorized Signatory &bull; ' + escapeHtml(c.pgName) + '</div>',
      '    </div>',
      '  </footer>',
      '</article>'
    ].join('\n');
  }

  function renderReceiptHtml(receipt, overrideDesign) {
    var design = String(overrideDesign || receipt.design || 'classic').toLowerCase();
    var context = extractContext(receipt);

    if (design === 'voucher') {
      return renderVoucherReceipt(context);
    }
    if (design === 'invoice') {
      return renderInvoiceReceipt(context);
    }
    return renderClassicReceipt(context);
  }

  global.PGReceipt = {
    escapeHtml: escapeHtml,
    amountToIndianWords: amountToIndianWords,
    formatIndianCurrency: formatIndianCurrency,
    formatDisplayDate: formatDisplayDate,
    formatRentMonth: formatRentMonth,
    renderReceiptHtml: renderReceiptHtml
  };
})(window);
