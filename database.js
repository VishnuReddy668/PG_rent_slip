/**
 * database.js
 * Client API adapter talking to server.js (which persists all user accounts,
 * PG profiles, tenants, and receipts in local data.db).
 */
(function (global) {
  'use strict';

  function sanitizePrefix(prefix) {
    var cleaned = String(prefix || 'REC')
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 10);
    return cleaned || 'REC';
  }

  function formatReceiptNumber(prefix, sequenceNumber) {
    var safePrefix = sanitizePrefix(prefix);
    var num = Math.max(1, parseInt(sequenceNumber, 10) || 1);
    return safePrefix + '-' + String(num).padStart(4, '0');
  }

  function apiRequest(url, options) {
    var fetchOptions = Object.assign(
      {
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json'
        }
      },
      options || {}
    );

    return fetch(url, fetchOptions).then(function (response) {
      return response.text().then(function (text) {
        var data = {};
        if (text) {
          try {
            data = JSON.parse(text);
          } catch (_err) {
            data = { error: text };
          }
        }
        if (!response.ok) {
          var err = new Error(data.error || ('Request failed (' + response.status + ')'));
          err.status = response.status;
          throw err;
        }
        return data;
      });
    });
  }

  function getCurrentUser() {
    return apiRequest('/api/auth/me', { method: 'GET' }).then(function (res) {
      return res.user || null;
    });
  }

  function register(payload) {
    return apiRequest('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.user;
    });
  }

  function login(payload) {
    return apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.user;
    });
  }

  function logout() {
    return apiRequest('/api/auth/logout', { method: 'POST' });
  }

  function forgotLookup(username) {
    return apiRequest('/api/auth/forgot/lookup', {
      method: 'POST',
      body: JSON.stringify({ username: username })
    });
  }

  function forgotReset(payload) {
    return apiRequest('/api/auth/forgot/reset', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  function saveReceiptDesign(receiptDesign) {
    return apiRequest('/api/settings/design', {
      method: 'PUT',
      body: JSON.stringify({ receiptDesign: receiptDesign })
    });
  }

  function getBootstrapData() {
    return apiRequest('/api/bootstrap', { method: 'GET' });
  }

  function saveProfileAndPrefix(profileInput, receiptPrefix) {
    return apiRequest('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(
        Object.assign({}, profileInput, {
          receiptPrefix: sanitizePrefix(receiptPrefix || 'REC')
        })
      )
    });
  }

  function saveTenant(tenantInput) {
    if (tenantInput.id) {
      return apiRequest('/api/tenants/' + encodeURIComponent(tenantInput.id), {
        method: 'PUT',
        body: JSON.stringify(tenantInput)
      }).then(function (res) {
        return res.tenant;
      });
    }
    return apiRequest('/api/tenants', {
      method: 'POST',
      body: JSON.stringify(tenantInput)
    }).then(function (res) {
      return res.tenant;
    });
  }

  function deleteTenant(id) {
    return apiRequest('/api/tenants/' + encodeURIComponent(id), {
      method: 'DELETE'
    });
  }

  function saveNewReceipt(receiptData) {
    return apiRequest('/api/receipts', {
      method: 'POST',
      body: JSON.stringify(receiptData)
    }).then(function (res) {
      return res.receipt;
    });
  }

  function deleteReceipt(id) {
    return apiRequest('/api/receipts/' + encodeURIComponent(id), {
      method: 'DELETE'
    });
  }

  function exportAllData() {
    return apiRequest('/api/backup/export', { method: 'GET' });
  }

  function restoreAllData(bundle) {
    return apiRequest('/api/backup/restore', {
      method: 'POST',
      body: JSON.stringify(bundle)
    });
  }

  function clearAllData() {
    return restoreAllData({
      pgProfile: null,
      tenants: [],
      receipts: [],
      settings: { receiptPrefix: 'REC', nextSequenceNumber: 1 }
    });
  }

  global.PGDB = {
    sanitizePrefix: sanitizePrefix,
    formatReceiptNumber: formatReceiptNumber,
    getCurrentUser: getCurrentUser,
    register: register,
    login: login,
    logout: logout,
    forgotLookup: forgotLookup,
    forgotReset: forgotReset,
    saveReceiptDesign: saveReceiptDesign,
    getBootstrapData: getBootstrapData,
    saveProfileAndPrefix: saveProfileAndPrefix,
    saveTenant: saveTenant,
    deleteTenant: deleteTenant,
    saveNewReceipt: saveNewReceipt,
    deleteReceipt: deleteReceipt,
    exportAllData: exportAllData,
    restoreAllData: restoreAllData,
    clearAllData: clearAllData
  };
})(window);
