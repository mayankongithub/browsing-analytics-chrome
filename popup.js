// Chrome compatibility: Polyfill for browser API
if (typeof browser === "undefined") {
  var browser = chrome;
}

// IMMEDIATE execution - with proper error handling for Firefox race condition
(function() {
  'use strict';

  console.log('Popup script starting...');

  // Apply theme synchronously
  try {
    if (localStorage.getItem('browsing-analytics-theme') === 'dark') {
      document.body.className = 'dark';
    }
  } catch (e) {
    console.error('Theme error:', e);
  }

  // Helper function to safely get extension URL
  function getExtensionURL(path) {
    try {
      if (typeof browser !== 'undefined' && browser.runtime && browser.runtime.getURL) {
        return browser.runtime.getURL(path);
      }
      // Fallback: construct URL manually
      var extensionId = location.hostname || 'extension';
      return 'moz-extension://' + extensionId + '/' + path;
    } catch (e) {
      console.error('Error getting URL:', e);
      // Last resort fallback
      return path;
    }
  }

  // Helper function to safely create tab
  function openTab(url) {
    try {
      if (typeof browser !== 'undefined' && browser.tabs && browser.tabs.create) {
        browser.tabs.create({url: url});
        console.log('Tab created successfully');
      } else {
        console.error('browser.tabs.create not available');
        // Try window.open as fallback
        window.open(url, '_blank');
      }
    } catch (e) {
      console.error('Error opening tab:', e);
      alert('Error opening page. Please reload the extension.');
    }
  }

  // Dashboard button
  var dashBtn = document.getElementById('d');
  if (dashBtn) {
    console.log('Dashboard button found');
    dashBtn.onclick = function(e) {
      e.preventDefault();
      e.stopPropagation();
      console.log('Dashboard clicked');
      var url = getExtensionURL('dashboard.html');
      console.log('Opening URL:', url);
      openTab(url);
      return false;
    };
  } else {
    console.error('Dashboard button NOT found');
  }

  // Settings button
  var setBtn = document.getElementById('s');
  if (setBtn) {
    console.log('Settings button found');
    setBtn.onclick = function(e) {
      e.preventDefault();
      e.stopPropagation();
      console.log('Settings clicked');
      var url = getExtensionURL('onboarding.html');
      console.log('Opening URL:', url);
      openTab(url);
      return false;
    };
  } else {
    console.error('Settings button NOT found');
  }

  console.log('Popup initialized');
})();
