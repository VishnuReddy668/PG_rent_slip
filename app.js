/**
 * app.js
 * Main application controller for PG Rent Receipt Generator.
 */
(function (global) {
  'use strict';

  var DB = global.PGDB;
  var ReceiptUI = global.PGReceipt;
  var Backup = global.PGBackup;

  var PAGE_META = {
    dashboard: {
      title: 'Dashboard',
      subtitle: 'Overview of rent collections and recent receipts'
    },
    generate: {
      title: 'Generate Receipt',
      subtitle: 'Create a new rent receipt and preview before saving'
    },
    history: {
      title: 'Receipt History',
      subtitle: 'Search, filter, reprint, or manage saved rent receipts'
    },
    tenants: {
      title: 'Tenants',
      subtitle: 'Manage resident profiles and view individual payment histories'
    },
    profile: {
      title: 'PG Profile',
      subtitle: 'Configure PG details, owner info, logo, and receipt numbering'
    },
    backup: {
      title: 'Backup & Restore',
      subtitle: 'Export local records to JSON or restore from a backup file'
    }
  };

  var state = {
    user: null,
    currentPage: 'dashboard',
    profile: null,
    settings: { receiptPrefix: 'REC', nextSequenceNumber: 1 },
    nextReceiptPreview: { sequenceNumber: 1, receiptNumber: 'REC-0001' },
    tenants: [],
    receipts: [],
    generateMode: 'saved',
    logoDraftDataUrl: '',
    pendingDraftReceipt: null,
    activePreviewReceipt: null,
    pendingBackupRestore: null,
    confirmCallback: null
  };

  function $(id) {
    return document.getElementById(id);
  }

  function getTodayIso() {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function getCurrentMonthYm() {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    return y + '-' + m;
  }

  function showToast(message, type) {
    var container = $('toast-container');
    if (!container) return;

    var toast = document.createElement('div');
    toast.className = 'toast ' + (type || 'info');
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(function () {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 3600);
  }

  /* ========================================================================
     Modals & Confirmation Dialog
     ======================================================================== */

  function openModal(modalId) {
    var el = $(modalId);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(modalId) {
    var el = $(modalId);
    if (el) el.classList.add('hidden');
    if (modalId === 'confirm-modal') {
      state.confirmCallback = null;
    }
    if (modalId === 'receipt-modal') {
      state.pendingDraftReceipt = null;
      state.activePreviewReceipt = null;
    }
  }

  function askConfirmation(options) {
    $('confirm-modal-title').textContent = options.title || 'Confirm Action';
    $('confirm-modal-message').textContent = options.message || 'Are you sure?';
    var acceptBtn = $('confirm-accept-btn');
    acceptBtn.textContent = options.confirmText || 'Confirm';
    acceptBtn.className = 'btn ' + (options.danger ? 'btn-danger' : 'btn-primary');
    state.confirmCallback = options.onConfirm || null;
    openModal('confirm-modal');
  }

  /* ========================================================================
     Navigation & Data Refresh
     ======================================================================== */

  function closeMobileSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebar-backdrop').classList.remove('visible');
  }

  function navigateTo(pageName) {
    if (!PAGE_META[pageName]) return;
    state.currentPage = pageName;

    document.querySelectorAll('.nav-item').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-page') === pageName);
    });

    document.querySelectorAll('.page-view').forEach(function (section) {
      section.classList.toggle('active', section.id === 'page-' + pageName);
    });

    $('page-title').textContent = PAGE_META[pageName].title;
    $('page-subtitle').textContent = PAGE_META[pageName].subtitle;

    closeMobileSidebar();

    if (pageName === 'generate') {
      updateGenerateSummary();
    } else if (pageName === 'profile') {
      populateProfileForm();
    } else if (pageName === 'backup') {
      renderBackupStats();
    }
  }

  function isProfileComplete(profile) {
    return Boolean(
      profile &&
      profile.pgName &&
      profile.ownerName &&
      profile.address &&
      profile.contactNumber
    );
  }

  function refreshAllState() {
    return DB.getBootstrapData()
      .then(function (data) {
        state.profile = data.profile || null;
        state.settings = data.settings || { receiptPrefix: 'REC', nextSequenceNumber: 1 };
        state.nextReceiptPreview = data.nextReceiptPreview || { sequenceNumber: 1, receiptNumber: 'REC-0001' };
        state.tenants = Array.isArray(data.tenants) ? data.tenants : [];
        state.receipts = Array.isArray(data.receipts) ? data.receipts : [];

        renderSidebarFooter();
        renderDashboard();
        populateTenantDropdown();
        updateGenerateNextNumber();
        updateGenerateSummary();
        renderHistoryTable();
        renderTenantsTable();
        renderBackupStats();
      })
      .catch(function (err) {
        if (err && err.status === 401) {
          state.user = null;
          showAuthScreen('Session expired. Please sign in again.');
          return;
        }
        throw err;
      });
  }

  function renderSidebarFooter() {
    var pgLabel = state.profile && state.profile.pgName
      ? state.profile.pgName
      : 'No PG profile configured';
    $('sidebar-pg-name').textContent = pgLabel;
    if (state.user) {
      $('sidebar-username').textContent = state.user.displayName + ' (@' + state.user.username + ')';
    }
  }

  /* ========================================================================
     Dashboard
     ======================================================================== */

  function renderDashboard() {
    var receipts = state.receipts;
    var currentYm = getCurrentMonthYm();

    var totalAmount = 0;
    var monthCount = 0;
    var monthAmount = 0;

    receipts.forEach(function (r) {
      var amt = Number(r.amount) || 0;
      totalAmount += amt;
      if (r.rentMonth === currentYm) {
        monthCount += 1;
        monthAmount += amt;
      }
    });

    $('stat-total-receipts').textContent = String(receipts.length);
    $('stat-total-collected').textContent = ReceiptUI.formatIndianCurrency(totalAmount);
    $('stat-month-receipts').textContent = String(monthCount);
    $('stat-month-label').textContent = ReceiptUI.formatRentMonth(currentYm);
    $('stat-month-collected').textContent = ReceiptUI.formatIndianCurrency(monthAmount);
    $('stat-active-tenants').textContent = state.tenants.length + ' saved tenant' + (state.tenants.length === 1 ? '' : 's');

    var alertBanner = $('profile-setup-alert');
    alertBanner.classList.toggle('hidden', isProfileComplete(state.profile));

    var tbody = $('dashboard-recent-tbody');
    var recent = receipts.slice(0, 6);
    if (recent.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" class="empty-cell">No receipts generated yet. Click "New Receipt" to create your first rent receipt.</td></tr>';
      return;
    }

    tbody.innerHTML = recent.map(function (r) {
      var tenantName = r.tenantSnapshot ? r.tenantSnapshot.name : '—';
      var room = r.tenantSnapshot ? r.tenantSnapshot.roomNumber : '—';
      var bal = Number(r.balanceAmount) || 0;
      var balClass = bal > 0 ? 'balance-due-pill' : 'balance-clear-pill';
      return [
        '<tr>',
        '  <td><span class="mono-code">' + ReceiptUI.escapeHtml(r.receiptNumber) + '</span></td>',
        '  <td>' + ReceiptUI.escapeHtml(ReceiptUI.formatDisplayDate(r.paymentDate)) + '</td>',
        '  <td>' + ReceiptUI.escapeHtml(tenantName) + '</td>',
        '  <td>' + ReceiptUI.escapeHtml(room) + '</td>',
        '  <td>' + ReceiptUI.escapeHtml(r.billingPeriodLabel || ReceiptUI.formatRentMonth(r.rentMonth)) + '</td>',
        '  <td><span class="method-badge">' + ReceiptUI.escapeHtml(r.paymentMethod) + '</span></td>',
        '  <td class="text-right amount-cell">' + ReceiptUI.escapeHtml(ReceiptUI.formatIndianCurrency(r.amount)) + '</td>',
        '  <td class="text-right amount-cell ' + balClass + '">' + ReceiptUI.escapeHtml(ReceiptUI.formatIndianCurrency(bal)) + '</td>',
        '  <td class="text-right"><button type="button" class="btn btn-sm btn-secondary" data-action="view-receipt" data-id="' + ReceiptUI.escapeHtml(r.id) + '">View / Print</button></td>',
        '</tr>'
      ].join('');
    }).join('');
  }

  /* ========================================================================
     PG Profile Page
     ======================================================================== */

  function populateProfileForm() {
    var p = state.profile || {};
    $('prof-pg-name').value = p.pgName || '';
    $('prof-owner-name').value = p.ownerName || '';
    $('prof-address').value = p.address || '';
    $('prof-contact').value = p.contactNumber || '';
    $('prof-email').value = p.email || '';
    $('prof-gstin').value = p.gstin || '';
    $('prof-receipt-prefix').value = state.settings.receiptPrefix || 'REC';

    state.logoDraftDataUrl = p.logoDataUrl || '';
    renderLogoPreview();
    updatePrefixPreview();
  }

  function renderLogoPreview() {
    var box = $('prof-logo-preview-box');
    var removeBtn = $('prof-remove-logo-btn');
    if (state.logoDraftDataUrl) {
      box.innerHTML = '<img src="' + ReceiptUI.escapeHtml(state.logoDraftDataUrl) + '" alt="PG Logo Preview">';
      removeBtn.classList.remove('hidden');
    } else {
      box.innerHTML = '<span class="logo-placeholder">No Logo</span>';
      removeBtn.classList.add('hidden');
    }
  }

  function updatePrefixPreview() {
    var prefix = DB.sanitizePrefix($('prof-receipt-prefix').value);
    var preview = DB.formatReceiptNumber(prefix, state.nextReceiptPreview.sequenceNumber);
    $('prof-next-preview').textContent = preview;
  }

  function handleLogoUpload(file) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast('Please select a logo image smaller than 2 MB.', 'error');
      return;
    }

    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || '');
      if (file.type === 'image/svg+xml') {
        state.logoDraftDataUrl = dataUrl;
        renderLogoPreview();
        return;
      }

      var img = new Image();
      img.onload = function () {
        var maxDim = 280;
        var w = img.width;
        var h = img.height;
        if (w <= maxDim && h <= maxDim) {
          state.logoDraftDataUrl = dataUrl;
          renderLogoPreview();
          return;
        }
        var scale = Math.min(maxDim / w, maxDim / h);
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        state.logoDraftDataUrl = canvas.toDataURL('image/png');
        renderLogoPreview();
      };
      img.onerror = function () {
        showToast('Unable to read the selected image file.', 'error');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  function handleProfileSubmit(event) {
    event.preventDefault();

    var pgName = $('prof-pg-name').value.trim();
    var ownerName = $('prof-owner-name').value.trim();
    var address = $('prof-address').value.trim();
    var contact = $('prof-contact').value.trim();
    var email = $('prof-email').value.trim();
    var gstin = $('prof-gstin').value.trim().toUpperCase();
    var prefix = $('prof-receipt-prefix').value.trim();

    if (!pgName || !ownerName || !address || !contact) {
      showToast('Please fill in PG Name, Owner Name, Address, and Contact Number.', 'error');
      return;
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showToast('Please enter a valid email address or leave it blank.', 'error');
      return;
    }

    DB.saveProfileAndPrefix(
      {
        pgName: pgName,
        ownerName: ownerName,
        address: address,
        contactNumber: contact,
        email: email,
        gstin: gstin,
        logoDataUrl: state.logoDraftDataUrl
      },
      prefix
    )
      .then(function () {
        return refreshAllState();
      })
      .then(function () {
        populateProfileForm();
        showToast('PG Profile and receipt settings saved.', 'success');
      })
      .catch(function (err) {
        showToast('Failed to save profile: ' + err.message, 'error');
      });
  }

  /* ========================================================================
     Tenant Management
     ======================================================================== */

  function renderTenantsTable() {
    var query = $('tenant-search').value.trim().toLowerCase();
    var receiptCounts = Object.create(null);

    state.receipts.forEach(function (r) {
      if (r.tenantId) {
        receiptCounts[r.tenantId] = (receiptCounts[r.tenantId] || 0) + 1;
      }
    });

    var filtered = state.tenants.filter(function (t) {
      if (!query) return true;
      return (
        String(t.name || '').toLowerCase().indexOf(query) !== -1 ||
        String(t.roomNumber || '').toLowerCase().indexOf(query) !== -1 ||
        String(t.mobileNumber || '').toLowerCase().indexOf(query) !== -1
      );
    });

    $('tenant-count-pill').textContent = filtered.length + ' tenant' + (filtered.length === 1 ? '' : 's');

    var tbody = $('tenants-tbody');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">' +
        (state.tenants.length === 0 ? 'No tenants added yet. Click "Add Tenant" to get started.' : 'No tenants match your search.') +
        '</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(function (t) {
      var count = receiptCounts[t.id] || 0;
      return [
        '<tr>',
        '  <td><strong>' + ReceiptUI.escapeHtml(t.name) + '</strong></td>',
        '  <td>' + ReceiptUI.escapeHtml(t.roomNumber) + '</td>',
        '  <td>' + ReceiptUI.escapeHtml(t.mobileNumber || '—') + '</td>',
        '  <td class="text-right amount-cell">' + ReceiptUI.escapeHtml(ReceiptUI.formatIndianCurrency(t.monthlyRent)) + '</td>',
        '  <td>' + ReceiptUI.escapeHtml(t.joiningDate ? ReceiptUI.formatDisplayDate(t.joiningDate) : '—') + '</td>',
        '  <td class="text-right">' + count + '</td>',
        '  <td class="text-right">',
        '    <div class="table-actions">',
        '      <button type="button" class="btn btn-sm btn-secondary" data-action="tenant-history" data-id="' + ReceiptUI.escapeHtml(t.id) + '">History</button>',
        '      <button type="button" class="btn btn-sm btn-secondary" data-action="edit-tenant" data-id="' + ReceiptUI.escapeHtml(t.id) + '">Edit</button>',
        '      <button type="button" class="btn btn-sm btn-danger-outline" data-action="delete-tenant" data-id="' + ReceiptUI.escapeHtml(t.id) + '">Delete</button>',
        '    </div>',
        '  </td>',
        '</tr>'
      ].join('');
    }).join('');
  }

  function openTenantModal(tenant) {
    $('tenant-modal-title').textContent = tenant ? 'Edit Tenant' : 'Add Tenant';
    $('tenant-edit-id').value = tenant ? tenant.id : '';
    $('tenant-name-input').value = tenant ? tenant.name : '';
    $('tenant-room-input').value = tenant ? tenant.roomNumber : '';
    $('tenant-mobile-input').value = tenant ? tenant.mobileNumber : '';
    $('tenant-rent-input').value = tenant ? tenant.monthlyRent : '';
    $('tenant-joining-input').value = tenant ? (tenant.joiningDate || '') : '';
    openModal('tenant-modal');
    $('tenant-name-input').focus();
  }

  function handleTenantSubmit(event) {
    event.preventDefault();

    var id = $('tenant-edit-id').value.trim();
    var name = $('tenant-name-input').value.trim();
    var roomNumber = $('tenant-room-input').value.trim();
    var mobileNumber = $('tenant-mobile-input').value.trim();
    var monthlyRent = Number($('tenant-rent-input').value);
    var joiningDate = $('tenant-joining-input').value.trim();

    if (!name || !roomNumber || !mobileNumber) {
      showToast('Please enter Tenant Name, Room Number, and Mobile Number.', 'error');
      return;
    }

    if (!Number.isFinite(monthlyRent) || monthlyRent <= 0) {
      showToast('Monthly rent must be greater than zero.', 'error');
      return;
    }

    DB.saveTenant({
      id: id || undefined,
      name: name,
      roomNumber: roomNumber,
      mobileNumber: mobileNumber,
      monthlyRent: monthlyRent,
      joiningDate: joiningDate
    })
      .then(function () {
        closeModal('tenant-modal');
        return refreshAllState();
      })
      .then(function () {
        showToast(id ? 'Tenant details updated.' : 'Tenant added successfully.', 'success');
      })
      .catch(function (err) {
        showToast('Failed to save tenant: ' + err.message, 'error');
      });
  }

  function openTenantHistory(tenantId) {
    var tenant = state.tenants.find(function (t) { return t.id === tenantId; });
    if (!tenant) return;

    var tenantReceipts = state.receipts.filter(function (r) {
      return r.tenantId === tenantId;
    });

    var totalPaid = tenantReceipts.reduce(function (sum, r) {
      return sum + (Number(r.amount) || 0);
    }, 0);

    $('tenant-history-title').textContent = tenant.name + ' — Payment History';
    $('tenant-history-subtitle').textContent =
      'Room ' + tenant.roomNumber + (tenant.mobileNumber ? ' • ' + tenant.mobileNumber : '');

    $('tenant-history-summary').innerHTML = [
      '<div><span class="muted-text">Monthly Rent:</span> <strong>' + ReceiptUI.escapeHtml(ReceiptUI.formatIndianCurrency(tenant.monthlyRent)) + '</strong></div>',
      '<div><span class="muted-text">Receipts Issued:</span> <strong>' + tenantReceipts.length + '</strong></div>',
      '<div><span class="muted-text">Total Paid:</span> <strong>' + ReceiptUI.escapeHtml(ReceiptUI.formatIndianCurrency(totalPaid)) + '</strong></div>'
    ].join('');

    var tbody = $('tenant-history-tbody');
    if (tenantReceipts.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">No receipts recorded for this tenant yet.</td></tr>';
    } else {
      tbody.innerHTML = tenantReceipts.map(function (r) {
        return [
          '<tr>',
          '  <td><span class="mono-code">' + ReceiptUI.escapeHtml(r.receiptNumber) + '</span></td>',
          '  <td>' + ReceiptUI.escapeHtml(ReceiptUI.formatDisplayDate(r.paymentDate)) + '</td>',
          '  <td>' + ReceiptUI.escapeHtml(r.billingPeriodLabel || ReceiptUI.formatRentMonth(r.rentMonth)) + '</td>',
          '  <td><span class="method-badge">' + ReceiptUI.escapeHtml(r.paymentMethod) + '</span></td>',
          '  <td class="text-right amount-cell">' + ReceiptUI.escapeHtml(ReceiptUI.formatIndianCurrency(r.amount)) + '</td>',
          '  <td class="text-right"><button type="button" class="btn btn-sm btn-secondary" data-action="view-receipt" data-id="' + ReceiptUI.escapeHtml(r.id) + '">View / Print</button></td>',
          '</tr>'
        ].join('');
      }).join('');
    }

    var quickBtn = $('tenant-history-new-receipt-btn');
    quickBtn.setAttribute('data-tenant-id', tenant.id);

    openModal('tenant-history-modal');
  }

  function promptDeleteTenant(tenantId) {
    var tenant = state.tenants.find(function (t) { return t.id === tenantId; });
    if (!tenant) return;

    askConfirmation({
      title: 'Delete Tenant',
      message: 'Remove "' + tenant.name + '" (Room ' + tenant.roomNumber + ') from saved tenants? Previously generated rent receipts will remain unchanged.',
      confirmText: 'Delete Tenant',
      danger: true,
      onConfirm: function () {
        DB.deleteTenant(tenantId)
          .then(function () {
            return refreshAllState();
          })
          .then(function () {
            showToast('Tenant removed. Past receipts were preserved.', 'success');
          })
          .catch(function (err) {
            showToast('Failed to delete tenant: ' + err.message, 'error');
          });
      }
    });
  }

  /* ========================================================================
     Generate Receipt
     ======================================================================== */

  function populateTenantDropdown() {
    var select = $('gen-tenant-select');
    var currentVal = select.value;

    var options = ['<option value="">-- Choose a tenant --</option>'];
    state.tenants.forEach(function (t) {
      options.push(
        '<option value="' + ReceiptUI.escapeHtml(t.id) + '">' +
        ReceiptUI.escapeHtml(t.name + ' (Room ' + t.roomNumber + ' — ' + ReceiptUI.formatIndianCurrency(t.monthlyRent) + ')') +
        '</option>'
      );
    });
    select.innerHTML = options.join('');

    if (currentVal && state.tenants.some(function (t) { return t.id === currentVal; })) {
      select.value = currentVal;
    }
  }

  function setGenerateMode(mode) {
    state.generateMode = mode === 'onetime' ? 'onetime' : 'saved';
    $('mode-saved-btn').classList.toggle('active', state.generateMode === 'saved');
    $('mode-onetime-btn').classList.toggle('active', state.generateMode === 'onetime');
    $('saved-tenant-group').classList.toggle('hidden', state.generateMode === 'onetime');

    if (state.generateMode === 'onetime') {
      $('gen-tenant-select').value = '';
    }
    updateGenerateSummary();
  }

  function handleSavedTenantChange() {
    var tenantId = $('gen-tenant-select').value;
    var tenant = state.tenants.find(function (t) { return t.id === tenantId; });
    if (tenant) {
      $('gen-tenant-name').value = tenant.name || '';
      $('gen-room-number').value = tenant.roomNumber || '';
      $('gen-actual-rent').value = tenant.monthlyRent || '';
      $('gen-amount').value = tenant.monthlyRent || '';
      $('gen-mobile-number').value = tenant.mobileNumber || '';
    }
    updateGenerateSummary();
  }

  function updateGenerateNextNumber() {
    var num = state.nextReceiptPreview.receiptNumber || 'REC-0001';
    $('gen-next-receipt-no').textContent = num;
    $('summary-receipt-no').textContent = num;
  }

  function updateGenerateSummary() {
    var pgName = state.profile && state.profile.pgName ? state.profile.pgName : 'Not configured';
    var tenantName = $('gen-tenant-name').value.trim() || '—';
    var room = $('gen-room-number').value.trim() || '—';
    var rentMonth = $('gen-rent-month').value;
    var method = $('gen-payment-method').value || 'UPI';
    var actualRaw = $('gen-actual-rent').value;
    var actualRent = Number(actualRaw);
    var amountRaw = $('gen-amount').value;
    var amount = Number(amountRaw);

    var validActual = actualRaw && Number.isFinite(actualRent) && actualRent > 0 ? actualRent : 0;
    var validPaid = amountRaw && Number.isFinite(amount) && amount > 0 ? amount : 0;
    var balance = Math.max(0, Number((validActual - validPaid).toFixed(2)));

    $('summary-pg-name').textContent = pgName;
    $('summary-receipt-no').textContent = state.nextReceiptPreview.receiptNumber;
    $('summary-tenant').textContent = tenantName;
    $('summary-room').textContent = room;
    $('summary-period').textContent = rentMonth ? ReceiptUI.formatRentMonth(rentMonth) : '—';
    $('summary-method').textContent = method;
    $('summary-actual-rent').textContent = ReceiptUI.formatIndianCurrency(validActual);
    $('gen-balance-display').value = ReceiptUI.formatIndianCurrency(balance);
    $('summary-balance').textContent = ReceiptUI.formatIndianCurrency(balance);

    if (validPaid > 0) {
      $('summary-amount').textContent = ReceiptUI.formatIndianCurrency(validPaid);
      $('gen-amount-words-preview').textContent = ReceiptUI.amountToIndianWords(validPaid);
    } else {
      $('summary-amount').textContent = '₹0.00';
      $('gen-amount-words-preview').textContent = 'Enter a valid amount above ₹0';
    }
  }

  function resetGenerateForm(keepDefaults) {
    $('generate-receipt-form').reset();
    $('gen-payment-date').value = getTodayIso();
    $('gen-rent-month').value = getCurrentMonthYm();
    $('gen-payment-method').value = 'UPI';
    $('gen-design').value = (state.settings && state.settings.receiptDesign) || 'classic';
    if (!keepDefaults) {
      setGenerateMode('saved');
    }
    updateGenerateSummary();
  }

  function buildCurrentPgSnapshot() {
    var p = state.profile || {};
    return {
      pgName: p.pgName || 'PG Accommodation',
      ownerName: p.ownerName || 'Authorized Signatory',
      address: p.address || '',
      contactNumber: p.contactNumber || '',
      email: p.email || '',
      gstin: p.gstin || '',
      logoDataUrl: p.logoDataUrl || ''
    };
  }

  function handleGenerateFormSubmit(event) {
    event.preventDefault();

    var isSavedMode = state.generateMode === 'saved';
    var selectedTenantId = isSavedMode ? $('gen-tenant-select').value.trim() : '';
    var selectedTenant = selectedTenantId
      ? state.tenants.find(function (t) { return t.id === selectedTenantId; })
      : null;

    if (isSavedMode && !selectedTenant) {
      showToast('Please select a saved tenant or switch to "One-Time Tenant".', 'error');
      return;
    }

    var tenantName = $('gen-tenant-name').value.trim();
    var roomNumber = $('gen-room-number').value.trim();
    var actualRent = Number($('gen-actual-rent').value);
    var amount = Number($('gen-amount').value);
    var paymentDate = $('gen-payment-date').value.trim();
    var rentMonth = $('gen-rent-month').value.trim();
    var paymentMethod = $('gen-payment-method').value.trim();
    var design = $('gen-design').value || 'classic';
    var transactionId = $('gen-transaction-id').value.trim();
    var mobileNumber = $('gen-mobile-number').value.trim();
    var remarks = $('gen-remarks').value.trim();

    if (!tenantName || !roomNumber) {
      showToast('Tenant Name and Room Number are required.', 'error');
      return;
    }

    if (!Number.isFinite(actualRent) || actualRent <= 0) {
      showToast('Actual monthly rent must be greater than zero.', 'error');
      return;
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Current paying rent must be greater than zero.', 'error');
      return;
    }

    if (!paymentDate || !rentMonth) {
      showToast('Please select both Payment Date and Rent Month.', 'error');
      return;
    }

    var balanceAmount = Math.max(0, Number((actualRent - amount).toFixed(2)));

    var draft = {
      receiptNumber: state.nextReceiptPreview.receiptNumber,
      sequenceNumber: state.nextReceiptPreview.sequenceNumber,
      tenantId: isSavedMode && selectedTenant ? selectedTenant.id : null,
      isOneTimeTenant: !isSavedMode,
      tenantSnapshot: {
        name: tenantName,
        roomNumber: roomNumber,
        mobileNumber: mobileNumber || (selectedTenant ? selectedTenant.mobileNumber : ''),
        monthlyRent: selectedTenant ? Number(selectedTenant.monthlyRent) : actualRent,
        joiningDate: selectedTenant ? (selectedTenant.joiningDate || '') : ''
      },
      pgSnapshot: buildCurrentPgSnapshot(),
      actualRent: actualRent,
      amount: amount,
      balanceAmount: balanceAmount,
      design: design,
      amountInWords: ReceiptUI.amountToIndianWords(amount),
      paymentDate: paymentDate,
      rentMonth: rentMonth,
      billingPeriodLabel: ReceiptUI.formatRentMonth(rentMonth),
      paymentMethod: paymentMethod,
      transactionId: transactionId,
      remarks: remarks
    };

    state.pendingDraftReceipt = draft;
    showReceiptPreviewModal(draft, { isDraft: true });
  }

  function renderActivePreviewDesign(designOverride) {
    if (!state.activePreviewReceipt) return;
    var design = designOverride || state.activePreviewReceipt.design || 'classic';
    var html = ReceiptUI.renderReceiptHtml(state.activePreviewReceipt, design);
    $('receipt-modal-sheet-container').innerHTML = html;
    $('print-root').innerHTML = html;
  }

  function showReceiptPreviewModal(receipt, options) {
    var isDraft = Boolean(options && options.isDraft);
    var design = receipt.design || (state.settings && state.settings.receiptDesign) || 'classic';
    state.activePreviewReceipt = receipt;

    $('receipt-modal-design-select').value = design;
    renderActivePreviewDesign(design);

    $('receipt-modal-title').textContent = isDraft
      ? 'Confirm New Rent Receipt (' + receipt.receiptNumber + ')'
      : 'Rent Receipt — ' + receipt.receiptNumber;
    $('receipt-modal-subtitle').textContent = isDraft
      ? 'Review all details below, then click "Confirm & Save Receipt" to store it.'
      : 'Saved local snapshot • Use Print / Save as PDF for an A4 copy';

    $('receipt-confirm-save-btn').classList.toggle('hidden', !isDraft);
    $('receipt-print-btn').classList.toggle('hidden', isDraft);

    openModal('receipt-modal');
  }

  function handleConfirmSaveReceipt() {
    if (!state.pendingDraftReceipt) return;
    var draft = state.pendingDraftReceipt;
    var btn = $('receipt-confirm-save-btn');
    btn.disabled = true;

    DB.saveNewReceipt(draft)
      .then(function (savedReceipt) {
        state.pendingDraftReceipt = null;
        return refreshAllState().then(function () {
          return savedReceipt;
        });
      })
      .then(function (savedReceipt) {
        showReceiptPreviewModal(savedReceipt, { isDraft: false });
        resetGenerateForm(true);
        showToast('Receipt ' + savedReceipt.receiptNumber + ' saved locally.', 'success');
      })
      .catch(function (err) {
        showToast('Failed to save receipt: ' + err.message, 'error');
      })
      .finally(function () {
        btn.disabled = false;
      });
  }

  /* ========================================================================
     Receipt History
     ======================================================================== */

  function renderHistoryTable() {
    var searchQuery = $('history-search').value.trim().toLowerCase();
    var monthFilter = $('history-filter-month').value.trim();
    var methodFilter = $('history-filter-method').value.trim();

    var filtered = state.receipts.filter(function (r) {
      if (monthFilter && r.rentMonth !== monthFilter) return false;
      if (methodFilter && r.paymentMethod !== methodFilter) return false;
      if (searchQuery) {
        var name = String((r.tenantSnapshot && r.tenantSnapshot.name) || '').toLowerCase();
        var num = String(r.receiptNumber || '').toLowerCase();
        var room = String((r.tenantSnapshot && r.tenantSnapshot.roomNumber) || '').toLowerCase();
        if (name.indexOf(searchQuery) === -1 && num.indexOf(searchQuery) === -1 && room.indexOf(searchQuery) === -1) {
          return false;
        }
      }
      return true;
    });

    var filteredTotal = filtered.reduce(function (sum, r) {
      return sum + (Number(r.amount) || 0);
    }, 0);

    $('history-filter-summary').textContent =
      filtered.length + ' receipt' + (filtered.length === 1 ? '' : 's') +
      ' • ' + ReceiptUI.formatIndianCurrency(filteredTotal);

    var tbody = $('history-tbody');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" class="empty-cell">' +
        (state.receipts.length === 0 ? 'No receipts saved yet.' : 'No receipts match the current filters.') +
        '</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(function (r) {
      var tenantName = r.tenantSnapshot ? r.tenantSnapshot.name : '—';
      var room = r.tenantSnapshot ? r.tenantSnapshot.roomNumber : '—';
      var bal = Number(r.balanceAmount) || 0;
      var balClass = bal > 0 ? 'balance-due-pill' : 'balance-clear-pill';
      return [
        '<tr>',
        '  <td><span class="mono-code">' + ReceiptUI.escapeHtml(r.receiptNumber) + '</span></td>',
        '  <td>' + ReceiptUI.escapeHtml(ReceiptUI.formatDisplayDate(r.paymentDate)) + '</td>',
        '  <td>' + ReceiptUI.escapeHtml(tenantName) + '</td>',
        '  <td>' + ReceiptUI.escapeHtml(room) + '</td>',
        '  <td>' + ReceiptUI.escapeHtml(r.billingPeriodLabel || ReceiptUI.formatRentMonth(r.rentMonth)) + '</td>',
        '  <td><span class="method-badge">' + ReceiptUI.escapeHtml(r.paymentMethod) + '</span></td>',
        '  <td class="text-right amount-cell">' + ReceiptUI.escapeHtml(ReceiptUI.formatIndianCurrency(r.amount)) + '</td>',
        '  <td class="text-right amount-cell ' + balClass + '">' + ReceiptUI.escapeHtml(ReceiptUI.formatIndianCurrency(bal)) + '</td>',
        '  <td class="text-right">',
        '    <div class="table-actions">',
        '      <button type="button" class="btn btn-sm btn-secondary" data-action="view-receipt" data-id="' + ReceiptUI.escapeHtml(r.id) + '">View / Print</button>',
        '      <button type="button" class="btn btn-sm btn-danger-outline" data-action="delete-receipt" data-id="' + ReceiptUI.escapeHtml(r.id) + '">Delete</button>',
        '    </div>',
        '  </td>',
        '</tr>'
      ].join('');
    }).join('');
  }

  function viewReceiptById(receiptId) {
    var receipt = state.receipts.find(function (r) { return r.id === receiptId; });
    if (!receipt) {
      showToast('Receipt record could not be found.', 'error');
      return;
    }
    showReceiptPreviewModal(receipt, { isDraft: false });
  }

  function promptDeleteReceipt(receiptId) {
    var receipt = state.receipts.find(function (r) { return r.id === receiptId; });
    if (!receipt) return;

    askConfirmation({
      title: 'Delete Receipt',
      message: 'Permanently delete receipt ' + receipt.receiptNumber + ' for ' + (receipt.tenantSnapshot ? receipt.tenantSnapshot.name : 'tenant') + '? This cannot be undone.',
      confirmText: 'Delete Receipt',
      danger: true,
      onConfirm: function () {
        DB.deleteReceipt(receiptId)
          .then(function () {
            return refreshAllState();
          })
          .then(function () {
            showToast('Receipt ' + receipt.receiptNumber + ' deleted.', 'success');
          })
          .catch(function (err) {
            showToast('Failed to delete receipt: ' + err.message, 'error');
          });
      }
    });
  }

  /* ========================================================================
     Backup & Restore
     ======================================================================== */

  function renderBackupStats() {
    $('bk-stat-profile').textContent = state.profile && state.profile.pgName ? state.profile.pgName : 'Not set';
    $('bk-stat-tenants').textContent = String(state.tenants.length);
    $('bk-stat-receipts').textContent = String(state.receipts.length);
  }

  function handleExportBackup() {
    DB.exportAllData()
      .then(function (bundle) {
        var filename = Backup.downloadJsonBackup(bundle);
        showToast('Backup exported to ' + filename, 'success');
      })
      .catch(function (err) {
        showToast('Export failed: ' + err.message, 'error');
      });
  }

  function handleImportFileSelected(file) {
    var previewBox = $('import-preview-box');
    var importBtn = $('import-backup-btn');
    state.pendingBackupRestore = null;
    importBtn.disabled = true;

    if (!file) {
      previewBox.classList.add('hidden');
      previewBox.innerHTML = '';
      return;
    }

    Backup.readAndValidateBackupFile(file)
      .then(function (result) {
        previewBox.classList.remove('hidden', 'error', 'valid');
        if (!result.valid) {
          previewBox.classList.add('error');
          previewBox.innerHTML =
            '<strong>Validation Failed:</strong><br>' +
            result.errors.slice(0, 6).map(ReceiptUI.escapeHtml).join('<br>');
          return;
        }

        state.pendingBackupRestore = result;
        importBtn.disabled = false;
        previewBox.classList.add('valid');

        var s = result.summary;
        previewBox.innerHTML = [
          '<strong>Valid Backup Ready to Restore</strong><br>',
          'PG Name: <strong>' + ReceiptUI.escapeHtml(s.pgName) + '</strong><br>',
          'Tenants: <strong>' + s.tenantCount + '</strong> &nbsp;|&nbsp; ',
          'Receipts: <strong>' + s.receiptCount + '</strong><br>',
          'Exported At: ' + ReceiptUI.escapeHtml(s.exportedAt ? new Date(s.exportedAt).toLocaleString() : 'Unknown')
        ].join('');
      })
      .catch(function (err) {
        previewBox.classList.remove('hidden', 'valid');
        previewBox.classList.add('error');
        previewBox.textContent = err.message || 'Unable to read backup file.';
      });
  }

  function promptImportRestore() {
    if (!state.pendingBackupRestore || !state.pendingBackupRestore.valid) return;
    var summary = state.pendingBackupRestore.summary;
    var normalized = state.pendingBackupRestore.normalized;

    askConfirmation({
      title: 'Confirm Backup Restore',
      message: 'Restoring this backup (' + summary.tenantCount + ' tenants, ' + summary.receiptCount + ' receipts) will overwrite all current local records. Continue?',
      confirmText: 'Overwrite & Restore',
      danger: true,
      onConfirm: function () {
        DB.restoreAllData(normalized)
          .then(function () {
            state.pendingBackupRestore = null;
            $('import-backup-input').value = '';
            $('import-preview-box').classList.add('hidden');
            $('import-backup-btn').disabled = true;
            return refreshAllState();
          })
          .then(function () {
            showToast('Backup restored successfully.', 'success');
          })
          .catch(function (err) {
            showToast('Restore failed: ' + err.message, 'error');
          });
      }
    });
  }

  function promptLoadSampleData() {
    var hasExisting = Boolean(state.profile) || state.tenants.length > 0 || state.receipts.length > 0;
    var message = hasExisting
      ? 'Loading sample data will overwrite your existing PG profile, tenants, and receipts. Proceed?'
      : 'Load a sample PG profile, 4 tenants, and 4 rent receipts for testing?';

    askConfirmation({
      title: 'Load Sample Testing Data',
      message: message,
      confirmText: 'Load Sample Data',
      danger: hasExisting,
      onConfirm: function () {
        var sample = Backup.createSampleDataset();
        DB.restoreAllData(sample)
          .then(function () {
            return refreshAllState();
          })
          .then(function () {
            showToast('Sample PG, tenant, and receipt records loaded.', 'success');
            navigateTo('dashboard');
          })
          .catch(function (err) {
            showToast('Failed to load sample data: ' + err.message, 'error');
          });
      }
    });
  }

  function promptClearAllData() {
    askConfirmation({
      title: 'Clear All Local Data',
      message: 'This will permanently erase your PG profile, all tenants, and all saved receipts from this browser. Make sure you have exported a JSON backup first!',
      confirmText: 'Erase Everything',
      danger: true,
      onConfirm: function () {
        DB.clearAllData()
          .then(function () {
            return refreshAllState();
          })
          .then(function () {
            showToast('All local records cleared.', 'success');
          })
          .catch(function (err) {
            showToast('Failed to clear data: ' + err.message, 'error');
          });
      }
    });
  }

  /* ========================================================================
     Event Binding & Initialization
     ======================================================================== */

  function bindEvents() {
    // Sidebar navigation
    document.querySelectorAll('.nav-item').forEach(function (btn) {
      btn.addEventListener('click', function () {
        navigateTo(btn.getAttribute('data-page'));
      });
    });

    // Quick navigation buttons
    document.addEventListener('click', function (event) {
      var navTarget = event.target.closest('[data-navigate]');
      if (navTarget) {
        navigateTo(navTarget.getAttribute('data-navigate'));
        return;
      }

      var closeTarget = event.target.closest('[data-close-modal]');
      if (closeTarget) {
        closeModal(closeTarget.getAttribute('data-close-modal'));
        return;
      }

      var actionBtn = event.target.closest('[data-action]');
      if (!actionBtn) return;

      var action = actionBtn.getAttribute('data-action');
      var id = actionBtn.getAttribute('data-id');

      if (action === 'view-receipt') {
        viewReceiptById(id);
      } else if (action === 'delete-receipt') {
        promptDeleteReceipt(id);
      } else if (action === 'edit-tenant') {
        var tenant = state.tenants.find(function (t) { return t.id === id; });
        if (tenant) openTenantModal(tenant);
      } else if (action === 'delete-tenant') {
        promptDeleteTenant(id);
      } else if (action === 'tenant-history') {
        openTenantHistory(id);
      }
    });

    // Close modals when clicking backdrop
    document.querySelectorAll('.modal-overlay').forEach(function (overlay) {
      overlay.addEventListener('click', function (event) {
        if (event.target === overlay) {
          closeModal(overlay.id);
        }
      });
    });

    // Escape closes top modal
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        ['confirm-modal', 'receipt-modal', 'tenant-history-modal', 'tenant-modal'].forEach(function (id) {
          var el = $(id);
          if (el && !el.classList.contains('hidden')) {
            closeModal(id);
          }
        });
      }
    });

    // Mobile sidebar drawer
    $('sidebar-toggle-btn').addEventListener('click', function () {
      $('sidebar').classList.add('open');
      $('sidebar-backdrop').classList.add('visible');
    });
    $('sidebar-close-btn').addEventListener('click', closeMobileSidebar);
    $('sidebar-backdrop').addEventListener('click', closeMobileSidebar);

    // Topbar New Receipt
    $('topbar-new-receipt-btn').addEventListener('click', function () {
      navigateTo('generate');
    });

    // Confirmation modal accept
    $('confirm-accept-btn').addEventListener('click', function () {
      var cb = state.confirmCallback;
      closeModal('confirm-modal');
      if (typeof cb === 'function') cb();
    });

    // Generate Receipt controls
    $('mode-saved-btn').addEventListener('click', function () { setGenerateMode('saved'); });
    $('mode-onetime-btn').addEventListener('click', function () { setGenerateMode('onetime'); });
    $('gen-tenant-select').addEventListener('change', handleSavedTenantChange);
    ['gen-tenant-name', 'gen-room-number', 'gen-actual-rent', 'gen-amount', 'gen-payment-date', 'gen-rent-month', 'gen-payment-method']
      .forEach(function (id) {
        $(id).addEventListener('input', updateGenerateSummary);
        $(id).addEventListener('change', updateGenerateSummary);
      });
    $('gen-design').addEventListener('change', function () {
      var design = $('gen-design').value || 'classic';
      if (state.settings) state.settings.receiptDesign = design;
      DB.saveReceiptDesign(design).catch(function () {});
    });
    $('gen-reset-btn').addEventListener('click', function () { resetGenerateForm(false); });
    $('generate-receipt-form').addEventListener('submit', handleGenerateFormSubmit);

    // Receipt Preview Modal controls
    $('receipt-modal-design-select').addEventListener('change', function () {
      var design = $('receipt-modal-design-select').value || 'classic';
      if (state.pendingDraftReceipt) {
        state.pendingDraftReceipt.design = design;
        $('gen-design').value = design;
      }
      if (state.activePreviewReceipt) {
        state.activePreviewReceipt.design = design;
      }
      if (state.settings) state.settings.receiptDesign = design;
      renderActivePreviewDesign(design);
      DB.saveReceiptDesign(design).catch(function () {});
    });
    $('receipt-confirm-save-btn').addEventListener('click', handleConfirmSaveReceipt);
    $('receipt-print-btn').addEventListener('click', function () {
      global.print();
    });

    // History filters
    $('history-search').addEventListener('input', renderHistoryTable);
    $('history-filter-month').addEventListener('change', renderHistoryTable);
    $('history-filter-method').addEventListener('change', renderHistoryTable);
    $('history-clear-filters-btn').addEventListener('click', function () {
      $('history-search').value = '';
      $('history-filter-month').value = '';
      $('history-filter-method').value = '';
      renderHistoryTable();
    });

    // Tenants page
    $('tenant-search').addEventListener('input', renderTenantsTable);
    $('add-tenant-btn').addEventListener('click', function () { openTenantModal(null); });
    $('tenant-form').addEventListener('submit', handleTenantSubmit);
    $('tenant-history-new-receipt-btn').addEventListener('click', function () {
      var tid = $('tenant-history-new-receipt-btn').getAttribute('data-tenant-id');
      closeModal('tenant-history-modal');
      navigateTo('generate');
      setGenerateMode('saved');
      if (tid) {
        $('gen-tenant-select').value = tid;
        handleSavedTenantChange();
      }
    });

    // PG Profile page
    $('prof-logo-input').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) {
        handleLogoUpload(e.target.files[0]);
      }
    });
    $('prof-remove-logo-btn').addEventListener('click', function () {
      state.logoDraftDataUrl = '';
      $('prof-logo-input').value = '';
      renderLogoPreview();
    });
    $('prof-receipt-prefix').addEventListener('input', updatePrefixPreview);
    $('pg-profile-form').addEventListener('submit', handleProfileSubmit);

    // Backup & Restore page
    $('export-backup-btn').addEventListener('click', handleExportBackup);
    $('import-backup-input').addEventListener('change', function (e) {
      handleImportFileSelected(e.target.files && e.target.files[0]);
    });
    $('import-backup-btn').addEventListener('click', promptImportRestore);
    $('load-sample-data-btn').addEventListener('click', promptLoadSampleData);
    $('clear-all-data-btn').addEventListener('click', promptClearAllData);

    // Auth controls
    $('auth-tab-login').addEventListener('click', function () { switchAuthTab('login'); });
    $('auth-tab-register').addEventListener('click', function () { switchAuthTab('register'); });
    $('login-form').addEventListener('submit', handleLoginSubmit);
    $('register-form').addEventListener('submit', handleRegisterSubmit);
    $('forgot-password-link').addEventListener('click', openForgotPasswordMode);
    $('forgot-back-btn').addEventListener('click', function () { switchAuthTab('login'); });
    $('forgot-lookup-btn').addEventListener('click', handleForgotLookup);
    $('forgot-form').addEventListener('submit', handleForgotReset);
    $('logout-btn').addEventListener('click', handleLogout);
  }

  /* ========================================================================
     Authentication Screen & Session Management
     ======================================================================== */

  function setAuthError(msg) {
    var box = $('auth-error-box');
    if (!msg) {
      box.classList.add('hidden');
      box.textContent = '';
    } else {
      $('auth-success-box').classList.add('hidden');
      box.classList.remove('hidden');
      box.textContent = msg;
    }
  }

  function setAuthSuccess(msg) {
    var box = $('auth-success-box');
    if (!msg) {
      box.classList.add('hidden');
      box.textContent = '';
    } else {
      $('auth-error-box').classList.add('hidden');
      box.classList.remove('hidden');
      box.textContent = msg;
    }
  }

  function switchAuthTab(tab) {
    var isLogin = tab !== 'register';
    $('auth-tab-login').classList.toggle('active', isLogin);
    $('auth-tab-register').classList.toggle('active', !isLogin);
    $('login-form').classList.toggle('hidden', !isLogin);
    $('register-form').classList.toggle('hidden', isLogin);
    $('forgot-form').classList.add('hidden');
    setAuthError('');
    setAuthSuccess('');
  }

  function openForgotPasswordMode() {
    $('login-form').classList.add('hidden');
    $('register-form').classList.add('hidden');
    $('forgot-form').classList.remove('hidden');
    $('forgot-step-lookup').classList.remove('hidden');
    $('forgot-step-reset').classList.add('hidden');
    $('forgot-username').value = $('login-username').value.trim();
    $('forgot-answer').value = '';
    $('forgot-new-password').value = '';
    $('forgot-confirm-password').value = '';
    setAuthError('');
    setAuthSuccess('');
  }

  function handleForgotLookup() {
    setAuthError('');
    var username = $('forgot-username').value.trim();
    if (!username) {
      setAuthError('Please enter your username.');
      return;
    }

    var btn = $('forgot-lookup-btn');
    btn.disabled = true;

    DB.forgotLookup(username)
      .then(function (res) {
        $('forgot-question-text').textContent = res.question;
        $('forgot-step-lookup').classList.add('hidden');
        $('forgot-step-reset').classList.remove('hidden');
        $('forgot-answer').focus();
      })
      .catch(function (err) {
        setAuthError(err && err.message ? err.message : 'Unable to find account.');
      })
      .finally(function () {
        btn.disabled = false;
      });
  }

  function handleForgotReset(event) {
    event.preventDefault();
    setAuthError('');

    var username = $('forgot-username').value.trim();
    var answer = $('forgot-answer').value.trim();
    var newPassword = $('forgot-new-password').value;
    var confirmPassword = $('forgot-confirm-password').value;

    if (!answer) {
      setAuthError('Please enter your verification answer.');
      return;
    }
    if (newPassword.length < 6) {
      setAuthError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setAuthError('New passwords do not match.');
      return;
    }

    var btn = $('forgot-reset-btn');
    btn.disabled = true;

    DB.forgotReset({
      username: username,
      answer: answer,
      newPassword: newPassword
    })
      .then(function () {
        switchAuthTab('login');
        $('login-username').value = username;
        $('login-password').value = '';
        setAuthSuccess('Password updated! You can now sign in with your new password.');
      })
      .catch(function (err) {
        setAuthError(err && err.message ? err.message : 'Failed to reset password.');
      })
      .finally(function () {
        btn.disabled = false;
      });
  }

  function showAuthScreen(errorMsg) {
    $('app-shell').classList.add('hidden');
    $('auth-screen').classList.remove('hidden');
    setAuthError(errorMsg || '');
  }

  function showAppShell(user) {
    state.user = user;
    $('auth-screen').classList.add('hidden');
    $('app-shell').classList.remove('hidden');
    return refreshAllState().then(function () {
      resetGenerateForm(false);
      navigateTo('dashboard');
    });
  }

  function handleLoginSubmit(event) {
    event.preventDefault();
    setAuthError('');
    setAuthSuccess('');

    var username = $('login-username').value.trim();
    var password = $('login-password').value;

    if (!username || !password) {
      setAuthError('Please enter your username and password.');
      return;
    }

    var btn = $('login-submit-btn');
    btn.disabled = true;

    DB.login({ username: username, password: password })
      .then(function (user) {
        $('login-form').reset();
        return showAppShell(user);
      })
      .catch(function (err) {
        setAuthError(err && err.message ? err.message : 'Sign in failed.');
      })
      .finally(function () {
        btn.disabled = false;
      });
  }

  function handleRegisterSubmit(event) {
    event.preventDefault();
    setAuthError('');
    setAuthSuccess('');

    var displayName = $('reg-display-name').value.trim();
    var username = $('reg-username').value.trim();
    var password = $('reg-password').value;
    var confirmPassword = $('reg-confirm-password').value;
    var securityQuestion = $('reg-security-question').value;
    var securityAnswer = $('reg-security-answer').value.trim();

    if (!displayName || !username || !password) {
      setAuthError('Please fill in all required account fields.');
      return;
    }

    if (password.length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }

    if (password !== confirmPassword) {
      setAuthError('Passwords do not match.');
      return;
    }

    if (!securityQuestion || !securityAnswer) {
      setAuthError('Please select a security question and provide an answer.');
      return;
    }

    var btn = $('register-submit-btn');
    btn.disabled = true;

    DB.register({
      displayName: displayName,
      username: username,
      password: password,
      securityQuestion: securityQuestion,
      securityAnswer: securityAnswer
    })
      .then(function (user) {
        $('register-form').reset();
        showToast('Account created and signed in as @' + user.username, 'success');
        return showAppShell(user);
      })
      .catch(function (err) {
        setAuthError(err && err.message ? err.message : 'Account creation failed.');
      })
      .finally(function () {
        btn.disabled = false;
      });
  }

  function handleLogout() {
    DB.logout()
      .catch(function () {
        // Ignore network errors on logout and return to login screen
      })
      .finally(function () {
        state.user = null;
        state.profile = null;
        state.tenants = [];
        state.receipts = [];
        state.pendingDraftReceipt = null;
        state.activePreviewReceipt = null;
        $('print-root').innerHTML = '';
        showAuthScreen('');
        switchAuthTab('login');
        showToast('Signed out.', 'success');
      });
  }

  function init() {
    bindEvents();

    if (global.location.protocol === 'file:') {
      $('file-protocol-warning').classList.remove('hidden');
      showAuthScreen('');
      return;
    }

    DB.getCurrentUser()
      .then(function (user) {
        if (user) {
          return showAppShell(user);
        }
        showAuthScreen('');
      })
      .catch(function (err) {
        showAuthScreen('Unable to connect to server: ' + (err && err.message ? err.message : err));
      });
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
