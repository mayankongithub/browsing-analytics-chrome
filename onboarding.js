// Chrome compatibility: Polyfill for browser API
if (typeof browser === "undefined") {
  var browser = chrome;
}

// Apply dark mode immediately to prevent flash
if (localStorage.getItem('browsing-analytics-theme') === 'dark') {
  document.documentElement.className = 'dark-mode-init';
}

document.addEventListener('DOMContentLoaded', () => {
  console.log('🚀 Onboarding page loaded');

  const apiKeyInput = document.getElementById('apiKey');
  const apiProviderHidden = document.getElementById('apiProvider');
  const saveBtn = document.getElementById('saveBtn');
  const toggleBtn = document.getElementById('toggleKey');
  const message = document.getElementById('message');
  const providerBtns = document.querySelectorAll('.provider-btn');

  let selectedProvider = '';

  // Provider selection
  providerBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      providerBtns.forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
      selectedProvider = btn.dataset.provider;
      apiProviderHidden.value = selectedProvider;
    });
  });

  // Toggle API key visibility (default: hidden for security)
  toggleBtn.addEventListener('click', () => {
    if (apiKeyInput.type === 'password') {
      apiKeyInput.type = 'text';
      toggleBtn.textContent = 'Hide';
      // Auto-hide after 10 seconds for security
      setTimeout(() => {
        if (apiKeyInput.type === 'text') {
          apiKeyInput.type = 'password';
          toggleBtn.textContent = 'Show';
        }
      }, 10000);
    } else {
      apiKeyInput.type = 'password';
      toggleBtn.textContent = 'Show';
    }
  });

  // Save API key and start tracking
  saveBtn.addEventListener('click', async () => {
    const apiKey = apiKeyInput.value.trim();
    const apiProvider = apiProviderHidden.value;

    if (!selectedProvider) {
      showMessage('Please select an AI provider', 'error');
      return;
    }

    if (!apiKey) {
      showMessage('Please enter an API key', 'error');
      return;
    }

    try {
      // Encrypt API key before saving
      const encryptedKey = await encryptApiKey(apiKey);

      // Save encrypted key to storage
      await browser.storage.local.set({
        encryptedApiKey: encryptedKey,
        apiProvider: apiProvider,
        setupComplete: true,
        setupDate: Date.now()
      });

      showMessage('✅ API key encrypted and saved! Starting dashboard...', 'success');

      setTimeout(() => {
        browser.tabs.create({ url: browser.runtime.getURL('dashboard.html') });
        window.close();
      }, 1500);
    } catch (error) {
      showMessage('Error: ' + error.message, 'error');
    }
  });

  // Simple encryption using XOR with a generated key
  async function encryptApiKey(apiKey) {
    // Generate or retrieve encryption key from extension ID (unique per installation)
    const extensionId = browser.runtime.id;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    // Create a hash-based key from extension ID
    const keyData = encoder.encode(extensionId + 'browsing-analytics-salt-2024');
    const hashBuffer = await crypto.subtle.digest('SHA-256', keyData);
    const key = new Uint8Array(hashBuffer);

    // Encrypt using XOR
    const dataBytes = encoder.encode(apiKey);
    const encrypted = new Uint8Array(dataBytes.length);

    for (let i = 0; i < dataBytes.length; i++) {
      encrypted[i] = dataBytes[i] ^ key[i % key.length];
    }

    // Convert to base64 for storage
    return btoa(String.fromCharCode(...encrypted));
  }



  function showMessage(text, type) {
    message.textContent = text;
    message.className = `message ${type}`;
    message.classList.remove('hidden');
    
    setTimeout(() => {
      message.classList.add('hidden');
    }, 5000);
  }
});
