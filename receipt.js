/**
 * receipt.js
 * Indian currency formatting, Indian Rupees amount-in-words converter,
 * date helpers, and A4 printable receipt HTML builder.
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
      // Handle large crores recursively in case value exceeds 99 crore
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

  function renderReceiptHtml(receipt) {
    var pg = receipt.pgSnapshot || {};
    var tenant = receipt.tenantSnapshot || {};

    var pgName = pg.pgName || 'PG Accommodation';
    var ownerName = pg.ownerName || 'Authorized Signatory';
    var address = pg.address || '';
    var contact = pg.contactNumber || '';
    var email = pg.email || '';
    var gstin = pg.gstin || '';
    var logoDataUrl = pg.logoDataUrl || '';

    var tenantName = tenant.name || 'Tenant';
    var roomNumber = tenant.roomNumber || '—';
    var mobileNumber = tenant.mobileNumber || '';

    var receiptNo = receipt.receiptNumber || 'PREVIEW';
    var paymentDateFormatted = formatDisplayDate(receipt.paymentDate);
    var billingPeriod = receipt.billingPeriodLabel || formatRentMonth(receipt.rentMonth);
    var amountFormatted = formatIndianCurrency(receipt.amount);
    var amountWords = receipt.amountInWords || amountToIndianWords(receipt.amount);
    var paymentMethod = receipt.paymentMethod || '—';
    var transactionId = receipt.transactionId || '';
    var remarks = receipt.remarks || '';

    var logoHtml = logoDataUrl
      ? '<div class="rcp-logo-wrap"><img src="' + escapeHtml(logoDataUrl) + '" alt="PG Logo" class="rcp-logo"></div>'
      : '';

    var contactLineParts = [];
    if (contact) contactLineParts.push('Ph: ' + escapeHtml(contact));
    if (email) contactLineParts.push('Email: ' + escapeHtml(email));
    if (gstin) contactLineParts.push('GSTIN: ' + escapeHtml(gstin));

    var transactionRowHtml = transactionId
      ? '<tr><th>Transaction Ref / ID</th><td>' + escapeHtml(transactionId) + '</td></tr>'
      : '';

    var mobileRowHtml = mobileNumber
      ? '<tr><th>Tenant Mobile</th><td>' + escapeHtml(mobileNumber) + '</td></tr>'
      : '';

    var remarksBlockHtml = remarks
      ? '<div class="rcp-remarks"><strong>Remarks:</strong> ' + escapeHtml(remarks) + '</div>'
      : '';

    return [
      '<article class="receipt-sheet">',
      '  <div class="rcp-top-accent"></div>',
      '  <header class="rcp-header">',
      '    <div class="rcp-pg-block">',
      logoHtml,
      '      <div class="rcp-pg-info">',
      '        <h2 class="rcp-pg-name">' + escapeHtml(pgName) + '</h2>',
      address ? '        <p class="rcp-pg-address">' + escapeHtml(address).replace(/\n/g, '<br>') + '</p>' : '',
      contactLineParts.length ? '        <p class="rcp-pg-contact">' + contactLineParts.join(' &nbsp;|&nbsp; ') + '</p>' : '',
      '      </div>',
      '    </div>',
      '    <div class="rcp-title-block">',
      '      <div class="rcp-doc-label">RENT RECEIPT</div>',
      '      <div class="rcp-meta-box">',
      '        <div><span>Receipt No.</span><strong>' + escapeHtml(receiptNo) + '</strong></div>',
      '        <div><span>Payment Date</span><strong>' + escapeHtml(paymentDateFormatted) + '</strong></div>',
      '      </div>',
      '    </div>',
      '  </header>',
      '',
      '  <div class="rcp-divider"></div>',
      '',
      '  <section class="rcp-acknowledgement">',
      '    <p>',
      '      Received with thanks from <strong>' + escapeHtml(tenantName) + '</strong>',
      '      (Room No. <strong>' + escapeHtml(roomNumber) + '</strong>) a sum of ',
      '      <strong>' + escapeHtml(amountFormatted) + '</strong> ',
      '      (<em>' + escapeHtml(amountWords) + '</em>) towards monthly PG accommodation rent for the billing period of ',
      '      <strong>' + escapeHtml(billingPeriod) + '</strong>.',
      '    </p>',
      '  </section>',
      '',
      '  <section class="rcp-details-grid">',
      '    <div class="rcp-detail-card">',
      '      <h3 class="rcp-section-heading">Tenant &amp; Stay Details</h3>',
      '      <table class="rcp-info-table">',
      '        <tr><th>Tenant Name</th><td>' + escapeHtml(tenantName) + '</td></tr>',
      '        <tr><th>Room Number</th><td>' + escapeHtml(roomNumber) + '</td></tr>',
      mobileRowHtml,
      '        <tr><th>Billing Period</th><td>' + escapeHtml(billingPeriod) + '</td></tr>',
      '      </table>',
      '    </div>',
      '    <div class="rcp-detail-card">',
      '      <h3 class="rcp-section-heading">Payment Details</h3>',
      '      <table class="rcp-info-table">',
      '        <tr><th>Payment Date</th><td>' + escapeHtml(paymentDateFormatted) + '</td></tr>',
      '        <tr><th>Payment Method</th><td>' + escapeHtml(paymentMethod) + '</td></tr>',
      transactionRowHtml,
      '        <tr><th>Receipt Status</th><td>Paid in Full</td></tr>',
      '      </table>',
      '    </div>',
      '  </section>',
      '',
      '  <section class="rcp-amount-box">',
      '    <div class="rcp-amount-row">',
      '      <div>',
      '        <div class="rcp-amount-label">Total Amount Received</div>',
      '        <div class="rcp-amount-words">' + escapeHtml(amountWords) + '</div>',
      '      </div>',
      '      <div class="rcp-amount-figure">' + escapeHtml(amountFormatted) + '</div>',
      '    </div>',
      remarksBlockHtml,
      '  </section>',
      '',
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
      '      <div class="rcp-signatory-name">' + escapeHtml(ownerName) + '</div>',
      '      <div class="rcp-signatory-role">Authorized Signatory &mdash; ' + escapeHtml(pgName) + '</div>',
      '    </div>',
      '  </footer>',
      '</article>'
    ].join('\n');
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
