/**
 * backup.js
 * Backup JSON export, strict backup validation, restore preparation,
 * and sample PG/tenant dataset for testing.
 */
(function (global) {
  'use strict';

  var VALID_PAYMENT_METHODS = ['Cash', 'UPI', 'Bank Transfer', 'Other'];

  function isPlainObject(val) {
    return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
  }

  function downloadJsonBackup(bundle) {
    var jsonText = JSON.stringify(bundle, null, 2);
    var blob = new Blob([jsonText], { type: 'application/json' });
    var url = URL.createObjectURL(blob);

    var dateStamp = new Date().toISOString().slice(0, 10);
    var filename = 'pg-receipt-backup-' + dateStamp + '.json';

    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);

    return filename;
  }

  function validateBackupPayload(raw) {
    var errors = [];

    if (!isPlainObject(raw)) {
      return {
        valid: false,
        errors: ['Backup file must contain a valid JSON object.']
      };
    }

    if (raw.schemaVersion !== undefined && raw.schemaVersion !== 1) {
      errors.push('Unsupported backup schema version: ' + String(raw.schemaVersion));
    }

    if (raw.pgProfile !== null && raw.pgProfile !== undefined && !isPlainObject(raw.pgProfile)) {
      errors.push('Invalid pgProfile section.');
    }

    if (!Array.isArray(raw.tenants)) {
      errors.push('Missing or invalid "tenants" list.');
    }

    if (!Array.isArray(raw.receipts)) {
      errors.push('Missing or invalid "receipts" list.');
    }

    if (raw.settings !== undefined && raw.settings !== null && !isPlainObject(raw.settings)) {
      errors.push('Invalid "settings" section.');
    }

    if (errors.length > 0) {
      return { valid: false, errors: errors };
    }

    // Validate tenants
    var seenTenantIds = Object.create(null);
    var normalizedTenants = [];
    raw.tenants.forEach(function (t, index) {
      if (!isPlainObject(t)) {
        errors.push('Tenant entry #' + (index + 1) + ' is not an object.');
        return;
      }
      var id = String(t.id || '').trim();
      var name = String(t.name || '').trim();
      var room = String(t.roomNumber || '').trim();
      var mobile = String(t.mobileNumber || '').trim();
      var rent = Number(t.monthlyRent);

      if (!id) errors.push('Tenant #' + (index + 1) + ' is missing an ID.');
      if (id && seenTenantIds[id]) errors.push('Duplicate tenant ID found: ' + id);
      if (id) seenTenantIds[id] = true;

      if (!name) errors.push('Tenant #' + (index + 1) + ' is missing a name.');
      if (!room) errors.push('Tenant #' + (index + 1) + ' is missing a room number.');
      if (!Number.isFinite(rent) || rent <= 0) {
        errors.push('Tenant "' + (name || '#' + (index + 1)) + '" has an invalid monthly rent.');
      }

      normalizedTenants.push({
        id: id,
        name: name,
        roomNumber: room,
        mobileNumber: mobile,
        monthlyRent: rent,
        joiningDate: String(t.joiningDate || '').trim(),
        createdAt: t.createdAt || new Date().toISOString(),
        updatedAt: t.updatedAt || new Date().toISOString()
      });
    });

    // Validate receipts
    var seenReceiptIds = Object.create(null);
    var seenReceiptNumbers = Object.create(null);
    var normalizedReceipts = [];
    var maxSeq = 0;

    raw.receipts.forEach(function (r, index) {
      if (!isPlainObject(r)) {
        errors.push('Receipt entry #' + (index + 1) + ' is not an object.');
        return;
      }
      var id = String(r.id || '').trim();
      var receiptNumber = String(r.receiptNumber || '').trim();
      var amount = Number(r.amount);
      var paymentDate = String(r.paymentDate || '').trim();
      var rentMonth = String(r.rentMonth || '').trim();
      var method = String(r.paymentMethod || '').trim();

      if (!id) errors.push('Receipt #' + (index + 1) + ' is missing an ID.');
      if (id && seenReceiptIds[id]) errors.push('Duplicate receipt ID found: ' + id);
      if (id) seenReceiptIds[id] = true;

      if (!receiptNumber) errors.push('Receipt #' + (index + 1) + ' is missing receiptNumber.');
      if (receiptNumber && seenReceiptNumbers[receiptNumber]) {
        errors.push('Duplicate receipt number in backup: ' + receiptNumber);
      }
      if (receiptNumber) seenReceiptNumbers[receiptNumber] = true;

      if (!Number.isFinite(amount) || amount <= 0) {
        errors.push('Receipt "' + (receiptNumber || '#' + (index + 1)) + '" has invalid amount.');
      }

      if (!paymentDate) errors.push('Receipt "' + (receiptNumber || '#' + (index + 1)) + '" is missing paymentDate.');
      if (!rentMonth) errors.push('Receipt "' + (receiptNumber || '#' + (index + 1)) + '" is missing rentMonth.');

      if (VALID_PAYMENT_METHODS.indexOf(method) === -1) {
        errors.push('Receipt "' + (receiptNumber || '#' + (index + 1)) + '" has unsupported paymentMethod: ' + method);
      }

      if (!isPlainObject(r.tenantSnapshot) || !String(r.tenantSnapshot.name || '').trim()) {
        errors.push('Receipt "' + (receiptNumber || '#' + (index + 1)) + '" has invalid tenantSnapshot.');
      }

      if (!isPlainObject(r.pgSnapshot)) {
        errors.push('Receipt "' + (receiptNumber || '#' + (index + 1)) + '" has invalid pgSnapshot.');
      }

      var seq = parseInt(r.sequenceNumber, 10);
      if (!Number.isFinite(seq) || seq < 1) {
        var tailMatch = /(\d+)$/.exec(receiptNumber);
        seq = tailMatch ? parseInt(tailMatch[1], 10) : index + 1;
      }
      if (seq > maxSeq) maxSeq = seq;

      var tenantSnap = isPlainObject(r.tenantSnapshot) ? r.tenantSnapshot : {};
      var pgSnap = isPlainObject(r.pgSnapshot) ? r.pgSnapshot : {};

      var actualRent = Number(r.actualRent) > 0
        ? Number(r.actualRent)
        : (Number(tenantSnap.monthlyRent) > 0 ? Number(tenantSnap.monthlyRent) : amount);
      var balanceAmount = r.balanceAmount !== undefined && Number.isFinite(Number(r.balanceAmount))
        ? Math.max(0, Number(r.balanceAmount))
        : Math.max(0, Number((actualRent - amount).toFixed(2)));
      var design = ['classic', 'voucher', 'invoice'].indexOf(String(r.design || 'classic')) !== -1
        ? String(r.design)
        : 'classic';

      normalizedReceipts.push({
        id: id,
        receiptNumber: receiptNumber,
        sequenceNumber: seq,
        tenantId: r.tenantId || null,
        isOneTimeTenant: Boolean(r.isOneTimeTenant),
        tenantSnapshot: {
          name: String(tenantSnap.name || '').trim(),
          roomNumber: String(tenantSnap.roomNumber || '').trim(),
          mobileNumber: String(tenantSnap.mobileNumber || '').trim(),
          monthlyRent: Number(tenantSnap.monthlyRent || 0),
          joiningDate: String(tenantSnap.joiningDate || '').trim()
        },
        pgSnapshot: {
          pgName: String(pgSnap.pgName || '').trim(),
          ownerName: String(pgSnap.ownerName || '').trim(),
          address: String(pgSnap.address || '').trim(),
          contactNumber: String(pgSnap.contactNumber || '').trim(),
          email: String(pgSnap.email || '').trim(),
          gstin: String(pgSnap.gstin || '').trim(),
          logoDataUrl: String(pgSnap.logoDataUrl || '')
        },
        actualRent: actualRent,
        amount: amount,
        balanceAmount: balanceAmount,
        design: design,
        amountInWords: String(r.amountInWords || global.PGReceipt.amountToIndianWords(amount)),
        paymentDate: paymentDate,
        rentMonth: rentMonth,
        billingPeriodLabel: String(r.billingPeriodLabel || global.PGReceipt.formatRentMonth(rentMonth)),
        paymentMethod: method || 'Other',
        transactionId: String(r.transactionId || '').trim(),
        remarks: String(r.remarks || '').trim(),
        createdAt: r.createdAt || new Date().toISOString()
      });
    });

    if (errors.length > 0) {
      return { valid: false, errors: errors };
    }

    var normalizedProfile = null;
    if (isPlainObject(raw.pgProfile)) {
      normalizedProfile = {
        id: 'main',
        pgName: String(raw.pgProfile.pgName || '').trim(),
        ownerName: String(raw.pgProfile.ownerName || '').trim(),
        address: String(raw.pgProfile.address || '').trim(),
        contactNumber: String(raw.pgProfile.contactNumber || '').trim(),
        email: String(raw.pgProfile.email || '').trim(),
        gstin: String(raw.pgProfile.gstin || '').trim().toUpperCase(),
        logoDataUrl: String(raw.pgProfile.logoDataUrl || ''),
        updatedAt: raw.pgProfile.updatedAt || new Date().toISOString()
      };
    }

    var rawSettings = isPlainObject(raw.settings) ? raw.settings : {};
    var prefix = global.PGDB.sanitizePrefix(rawSettings.receiptPrefix || 'REC');
    var nextSeq = Math.max(parseInt(rawSettings.nextSequenceNumber, 10) || 1, maxSeq + 1, 1);
    var receiptDesign = ['classic', 'voucher', 'invoice'].indexOf(String(rawSettings.receiptDesign || 'classic')) !== -1
      ? String(rawSettings.receiptDesign)
      : 'classic';

    return {
      valid: true,
      errors: [],
      summary: {
        exportedAt: raw.exportedAt || null,
        pgName: normalizedProfile && normalizedProfile.pgName ? normalizedProfile.pgName : 'Not set',
        tenantCount: normalizedTenants.length,
        receiptCount: normalizedReceipts.length,
        receiptPrefix: prefix,
        nextSequenceNumber: nextSeq
      },
      normalized: {
        pgProfile: normalizedProfile,
        tenants: normalizedTenants,
        receipts: normalizedReceipts,
        settings: {
          receiptPrefix: prefix,
          nextSequenceNumber: nextSeq,
          receiptDesign: receiptDesign
        }
      }
    };
  }

  function readAndValidateBackupFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file) {
        reject(new Error('No file selected.'));
        return;
      }

      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = JSON.parse(String(reader.result || ''));
          resolve(validateBackupPayload(parsed));
        } catch (err) {
          resolve({
            valid: false,
            errors: ['Invalid JSON file: ' + (err && err.message ? err.message : 'Unable to parse')]
          });
        }
      };
      reader.onerror = function () {
        reject(new Error('Unable to read the selected file.'));
      };
      reader.readAsText(file);
    });
  }

  function createSampleDataset() {
    var now = new Date();
    var currentYear = now.getFullYear();
    var currentMonth = String(now.getMonth() + 1).padStart(2, '0');
    var currentYM = currentYear + '-' + currentMonth;
    var prevMonthDate = new Date(currentYear, now.getMonth() - 1, 1);
    var prevYM = prevMonthDate.getFullYear() + '-' + String(prevMonthDate.getMonth() + 1).padStart(2, '0');

    var todayIso = now.toISOString().slice(0, 10);
    var prevDateIso = prevYM + '-05';

    var pgProfile = {
      id: 'main',
      pgName: 'Sri Lakshmi Executive PG',
      ownerName: 'Ramesh Kulkarni',
      address: '#48, 4th Main Road, BTM Layout 2nd Stage,\nBengaluru, Karnataka - 560076',
      contactNumber: '+91 98450 11223',
      email: 'desk@lakshmipg.in',
      gstin: '29AABCU9603R1ZM',
      logoDataUrl: '',
      updatedAt: now.toISOString()
    };

    var tenants = [
      {
        id: 'tnt_sample_1',
        name: 'Aarav Sharma',
        roomNumber: '101',
        mobileNumber: '9876543210',
        monthlyRent: 9500,
        joiningDate: '2026-01-05',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      },
      {
        id: 'tnt_sample_2',
        name: 'Karthik Nair',
        roomNumber: '104',
        mobileNumber: '9880123456',
        monthlyRent: 8500,
        joiningDate: '2026-03-01',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      },
      {
        id: 'tnt_sample_3',
        name: 'Vikram Patel',
        roomNumber: '202',
        mobileNumber: '9741239876',
        monthlyRent: 11000,
        joiningDate: '2026-02-10',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      },
      {
        id: 'tnt_sample_4',
        name: 'Rohan Deshmukh',
        roomNumber: '205',
        mobileNumber: '9900112233',
        monthlyRent: 8000,
        joiningDate: '2026-06-01',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      }
    ];

    function makeReceipt(seq, tenant, actualRent, amount, design, paymentDate, rentMonth, method, txnId, remarks) {
      var balance = Math.max(0, Number((actualRent - amount).toFixed(2)));
      return {
        id: 'rcp_sample_' + seq,
        receiptNumber: 'REC-' + String(seq).padStart(4, '0'),
        sequenceNumber: seq,
        tenantId: tenant.id,
        isOneTimeTenant: false,
        tenantSnapshot: {
          name: tenant.name,
          roomNumber: tenant.roomNumber,
          mobileNumber: tenant.mobileNumber,
          monthlyRent: tenant.monthlyRent,
          joiningDate: tenant.joiningDate
        },
        pgSnapshot: Object.assign({}, pgProfile),
        actualRent: actualRent,
        amount: amount,
        balanceAmount: balance,
        design: design,
        amountInWords: global.PGReceipt.amountToIndianWords(amount),
        paymentDate: paymentDate,
        rentMonth: rentMonth,
        billingPeriodLabel: global.PGReceipt.formatRentMonth(rentMonth),
        paymentMethod: method,
        transactionId: txnId,
        remarks: remarks,
        createdAt: now.toISOString()
      };
    }

    var receipts = [
      makeReceipt(1, tenants[0], 9500, 9500, 'voucher', prevDateIso, prevYM, 'UPI', 'UPI631098451234', '2-sharing AC room'),
      makeReceipt(2, tenants[1], 8500, 6000, 'voucher', prevDateIso, prevYM, 'Bank Transfer', 'IMPS202611058821', 'Partial payment; balance ₹2,500 due'),
      makeReceipt(3, tenants[0], 9500, 9500, 'invoice', todayIso, currentYM, 'UPI', 'UPI634012987654', 'Paid on time'),
      makeReceipt(4, tenants[2], 11000, 11000, 'classic', todayIso, currentYM, 'Cash', '', 'Single room rent including Wi-Fi')
    ];

    return {
      pgProfile: pgProfile,
      tenants: tenants,
      receipts: receipts,
      settings: {
        receiptPrefix: 'REC',
        nextSequenceNumber: 5,
        receiptDesign: 'voucher'
      }
    };
  }

  global.PGBackup = {
    downloadJsonBackup: downloadJsonBackup,
    validateBackupPayload: validateBackupPayload,
    readAndValidateBackupFile: readAndValidateBackupFile,
    createSampleDataset: createSampleDataset
  };
})(window);
