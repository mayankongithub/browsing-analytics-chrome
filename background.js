// AI Browsing Analytics - Background Script (Chrome Compatible)

// Chrome compatibility: Polyfill for browser API
if (typeof browser === "undefined") {
  globalThis.browser = chrome;
}

console.log('🚀 AI Browsing Analytics background script loaded');

// Handle browser action click - open dashboard directly (NO POPUP)
// Manifest V3: Use chrome.action instead of browser.browserAction
const actionAPI = chrome.action || browser.browserAction;
actionAPI.onClicked.addListener(() => {
  console.log('🖱️ Extension icon clicked - opening dashboard');
  chrome.tabs.create({
    url: chrome.runtime.getURL('dashboard.html')
  }).then(() => {
    console.log('✅ Dashboard opened successfully');
  }).catch(err => {
    console.error('❌ Error opening dashboard:', err);
  });
});

// Wait for extension to be fully initialized before doing cleanup
browser.runtime.onStartup.addListener(() => {
  console.log('Extension started - scheduling cleanup');
  setTimeout(() => {
    cleanupExtensionPages().catch(err => console.error('Cleanup error:', err));
  }, 2000); // Wait 2 seconds for everything to initialize
});

browser.runtime.onInstalled.addListener(async (details) => {
  console.log('Extension installed/updated:', details.reason);

  if (details.reason === 'install') {
    console.log('✨ First time install - Welcome!');
    // Open onboarding page for new users
    browser.tabs.create({ url: browser.runtime.getURL('onboarding.html') });
  } else if (details.reason === 'update') {
    const oldVersion = details.previousVersion;
    const newVersion = browser.runtime.getManifest().version;
    console.log(`🔄 Updated from ${oldVersion} to ${newVersion}`);
    console.log('✅ All your previous data has been preserved!');

    // Verify data integrity after update
    const { dailyData, categories, visits } = await browser.storage.local.get(['dailyData', 'categories', 'visits']);
    if (dailyData) {
      const totalDays = Object.keys(dailyData).length;
      console.log(`✅ Preserved ${totalDays} days of browsing data`);
    }
    if (categories) {
      const totalCategories = Object.keys(categories).length;
      console.log(`✅ Preserved ${totalCategories} categorized websites`);
    }
    if (visits) {
      console.log(`✅ Preserved ${visits.length} visit records`);
    }
  }

  // Clean up extension pages from tracking data
  setTimeout(() => {
    cleanupExtensionPages().catch(err => console.error('Cleanup error:', err));
  }, 2000);
});

async function cleanupExtensionPages() {
  try {
    const extensionId = browser.runtime.id;
    const { dailyData, visits } = await browser.storage.local.get(['dailyData', 'visits']);

    let cleaned = false;

    // Clean dailyData
    if (dailyData) {
      for (const date in dailyData) {
        for (const key in dailyData[date]) {
          const entry = dailyData[date][key];
          if (entry.url && (entry.url.includes(extensionId) || entry.url.startsWith('moz-extension:'))) {
            console.log('🧹 Removing extension page:', entry.title);
            delete dailyData[date][key];
            cleaned = true;
          }
        }
      }
    }

    // Clean visits
    let cleanedVisits = [];
    if (visits && Array.isArray(visits)) {
      cleanedVisits = visits.filter(v => {
        if (v.url && (v.url.includes(extensionId) || v.url.startsWith('moz-extension:'))) {
          console.log('🧹 Removing visit:', v.title);
          return false;
        }
        return true;
      });
      if (cleanedVisits.length !== visits.length) {
        cleaned = true;
      }
    }

    if (cleaned) {
      await browser.storage.local.set({
        dailyData: dailyData || {},
        visits: cleanedVisits
      });
      console.log('✅ Cleaned up extension pages from tracking data');
    }
  } catch (error) {
    console.error('Error cleaning up extension pages:', error);
  }
}

// Decrypt API key from storage
async function decryptApiKey(encryptedKey) {
  try {
    const extensionId = browser.runtime.id;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    // Create same hash-based key
    const keyData = encoder.encode(extensionId + 'browsing-analytics-salt-2024');
    const hashBuffer = await crypto.subtle.digest('SHA-256', keyData);
    const key = new Uint8Array(hashBuffer);

    // Decode from base64
    const encrypted = new Uint8Array(
      atob(encryptedKey).split('').map(c => c.charCodeAt(0))
    );

    // Decrypt using XOR
    const decrypted = new Uint8Array(encrypted.length);
    for (let i = 0; i < encrypted.length; i++) {
      decrypted[i] = encrypted[i] ^ key[i % key.length];
    }

    return decoder.decode(decrypted);
  } catch (error) {
    console.error('Failed to decrypt API key:', error);
    return null;
  }
}

let currentTab = null;
let startTime = null;
let lastCheckTime = Date.now();
let isBrowserWindowFocused = true; // Track if browser window has focus
let autoSaveInterval = null; // Periodic save interval

// Advanced Distraction Detection - Hybrid Scoring Algorithm
let browsingSession = []; // Stores all visits for analysis
const SLIDING_WINDOW = 15 * 60 * 1000; // 15 minutes
const DISTRACTION_THRESHOLD = 0.65; // 0-1 scale, 0.65 = moderately distracted

// Category weights for scoring (-1 to +1)
const CATEGORY_WEIGHTS = {
  'Productive': 1.0,
  'Education': 0.8,
  'News': 0.3,
  'Shopping': 0.0,
  'Other': 0.0,
  'Social Media': -0.8,
  'Entertainment': -0.9
};

// Scoring weights for hybrid algorithm
const SCORING_WEIGHTS = {
  productiveRatio: 0.35,      // How much time on productive sites
  contextSwitching: 0.25,      // Frequency of tab switching
  distractionStreak: 0.20,     // Consecutive distraction sites
  durationOnDistraction: 0.15, // Time spent on distracting sites
  recoveryTime: 0.05           // Time to return to productive work
};

// Initialize on install - ALWAYS open onboarding if no API key
browser.runtime.onInstalled.addListener(async () => {
  const { apiKey, dailyData, categories } = await browser.storage.local.get(['apiKey', 'dailyData', 'categories']);

  // Initialize storage
  if (!dailyData) {
    await browser.storage.local.set({ dailyData: {}, categories: {} });
    console.log('✅ Storage initialized');
  }

  // Always open onboarding if no API key
  if (!apiKey) {
    console.log('📝 Opening onboarding - no API key');
    await browser.tabs.create({ url: browser.runtime.getURL('onboarding.html') });
  }
});

// Detect system sleep/wake by monitoring time jumps
// This catches laptop lid close, sleep mode, system suspend
// ALSO ensures tracking is active on the current tab
setInterval(() => {
  const now = Date.now();
  const timeSinceLastCheck = now - lastCheckTime;

  // If more than 2 minutes passed since last check, system was likely asleep
  // Normal interval is 30 seconds, so 2+ minutes = sleep/suspend
  if (timeSinceLastCheck > 2 * 60 * 1000) {
    console.log(`💤 Detected system sleep/wake! Time jump: ${Math.round(timeSinceLastCheck / 1000)}s`);

    // Save current session before adjusting (counts time BEFORE sleep)
    if (currentTab && startTime) {
      const timeBeforeSleep = lastCheckTime - startTime;
      console.log(`💾 Saving ${Math.round(timeBeforeSleep / 1000)}s tracked before sleep`);

      // Save the time we tracked before sleep
      saveCurrentTabTime().catch(err => console.error('Error saving time before sleep:', err));

      // Reset tracking for when we wake up
      currentTab = null;
      startTime = null;
    }

    // System just woke up - start tracking the current tab if browser is focused
    console.log('⏰ System woke up - checking current tab...');
    browser.tabs.query({ active: true, currentWindow: true }).then(tabs => {
      if (tabs && tabs[0]) {
        const tab = tabs[0];
        if (tab.url &&
            !tab.url.startsWith('about:') &&
            !tab.url.startsWith('moz-extension:') &&
            !tab.url.startsWith('chrome-extension:') &&
            !tab.url.startsWith('chrome:') &&
            !tab.url.startsWith('edge:')) {
          console.log('🎯 Starting tracking on current tab after system wake:', tab.title);
          startTracking(tab);
        } else {
          console.log('⏭️ Current tab is internal page, waiting for user navigation');
        }
      }
    }).catch(err => {
      console.error('Error getting active tab after system wake:', err);
    });
  } else {
    // Normal heartbeat - ensure we're still tracking the current active tab
    // This fixes the issue where tracking stops for unknown reasons
    if (isBrowserWindowFocused && !currentTab) {
      console.log('🔍 Heartbeat: No active tracking detected, checking current tab...');
      browser.tabs.query({ active: true, currentWindow: true }).then(tabs => {
        if (tabs && tabs[0]) {
          const tab = tabs[0];
          if (tab.url &&
              !tab.url.startsWith('about:') &&
              !tab.url.startsWith('moz-extension:') &&
              !tab.url.startsWith('chrome-extension:') &&
              !tab.url.startsWith('chrome:') &&
              !tab.url.startsWith('edge:') &&
              !tab.url.startsWith('file:')) {
            console.log('🔄 Re-starting tracking on current tab:', tab.title);
            startTrackingTab(tab.id).catch(err => console.error('Error restarting tracking:', err));
          }
        }
      }).catch(err => {
        console.error('Error in heartbeat check:', err);
      });
    }
  }

  lastCheckTime = now;
}, 30 * 1000); // Check every 30 seconds (faster detection)

// Detect when screen locks (laptop lid close with lock screen)
browser.idle.setDetectionInterval(15);
browser.idle.onStateChanged.addListener((newState) => {
  if (newState === 'locked') {
    console.log('🔒 Screen locked - saving current time');
    // Save time immediately when screen locks
    saveCurrentTabTime().catch(err => console.error('Error saving time on lock:', err));
    // Reset tracking to start fresh when unlocked
    currentTab = null;
    startTime = null;
  } else if (newState === 'active') {
    console.log('✅ System/screen unlocked - resuming tracking');
    // Reset lastCheckTime so we don't detect unlock as a sleep event
    lastCheckTime = Date.now();

    // Immediately start tracking the currently active tab
    browser.tabs.query({ active: true, currentWindow: true }).then(tabs => {
      if (tabs && tabs[0]) {
        const tab = tabs[0];
        if (tab.url &&
            !tab.url.startsWith('about:') &&
            !tab.url.startsWith('moz-extension:') &&
            !tab.url.startsWith('chrome-extension:') &&
            !tab.url.startsWith('chrome:') &&
            !tab.url.startsWith('edge:')) {
          console.log('🎯 Starting tracking on current tab after wake:', tab.title);
          startTracking(tab);
        } else {
          console.log('⏭️ Current tab is internal page, waiting for user navigation');
        }
      }
    }).catch(err => {
      console.error('Error getting active tab after wake:', err);
    });
  }
});

// Detect when browser window loses/gains focus (user switches to another app)
browser.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === browser.windows.WINDOW_ID_NONE) {
    // Browser lost focus - user switched to another application
    console.log('👋 Browser lost focus - pausing tracking');
    isBrowserWindowFocused = false;

    // Save current time before pausing
    if (currentTab && startTime) {
      await saveCurrentTabTime().catch(err => console.error('Error saving time on focus loss:', err));
      currentTab = null;
      startTime = null;
    }
  } else {
    // Browser gained focus - user came back
    console.log('👁️ Browser gained focus - resuming tracking');
    isBrowserWindowFocused = true;
    lastCheckTime = Date.now(); // Reset to avoid false sleep detection

    // Start tracking the active tab
    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (activeTab && activeTab.url && !activeTab.url.startsWith('about:') && !activeTab.url.startsWith('moz-extension:')) {
        startTracking(activeTab);
      }
    } catch (err) {
      console.error('Error getting active tab on focus:', err);
    }
  }
});

// Simple message handler
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'testCategorize') {
    handleTestCategorize(message, sendResponse);
    return true; // Keep channel open for async response
  }

  if (message.action === 'generateWeeklyReport') {
    handleGenerateWeeklyReport(sendResponse);
    return true; // Keep channel open for async response
  }

  if (message.action === 'getTrackingStatus') {
    const status = {
      isTracking: currentTab !== null,
      currentTab: currentTab ? {
        url: currentTab.url,
        title: currentTab.title,
        trackingFor: Math.round((Date.now() - startTime) / 1000)
      } : null,
      isBrowserFocused: isBrowserWindowFocused,
      lastCheckTime: new Date(lastCheckTime).toLocaleTimeString()
    };
    sendResponse({ success: true, status });
    return false;
  }

  if (message.action === 'saveCurrent') {
    // Save current tab immediately (before showing dashboard)
    if (currentTab && startTime) {
      saveCurrentTabTime(true).then(() => {
        sendResponse({ success: true, message: 'Saved current tab' });
      }).catch(err => {
        sendResponse({ success: false, error: err.message });
      });
      return true; // Keep channel open for async
    } else {
      sendResponse({ success: false, message: 'No active tracking' });
      return false;
    }
  }

  return false;
});

async function handleGenerateWeeklyReport(sendResponse) {
  try {
    const report = await generateWeeklyDistractionReport();
    sendResponse({ success: true, report });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}

async function handleTestCategorize(message, sendResponse) {
  try {
    const { apiKey, apiProvider, apiUrl } = await browser.storage.local.get(['apiKey', 'apiProvider', 'apiUrl']);

    if (!apiKey) {
      sendResponse({ success: false, error: 'No API key set' });
      return;
    }

    const category = await categorizeWithAI(message.url, message.title, apiKey, apiProvider, apiUrl);
    sendResponse({ success: true, category });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}

// Track when user switches tabs - save time for previous tab
browser.tabs.onActivated.addListener(({ tabId }) => {
  // Stop auto-save when switching tabs
  stopAutoSave();
  // Fire and forget - don't block UI
  saveCurrentTabTime().catch(err => console.error('Error saving time on tab switch:', err));
  startTrackingTab(tabId).catch(err => console.error('Error starting tracking:', err));
});

// Track when URL changes in current tab
browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.active) {
    // Stop auto-save when URL changes
    stopAutoSave();
    // Fire and forget - don't block UI
    saveCurrentTabTime().catch(err => console.error('Error saving time on URL update:', err));
    startTrackingTab(tabId).catch(err => console.error('Error starting tracking:', err));
  }
});

// Save time when tab is closed
browser.tabs.onRemoved.addListener((tabId) => {
  if (currentTab && currentTab.tabId === tabId) {
    // Stop auto-save when tab closes
    stopAutoSave();
    // Fire and forget - don't block UI
    saveCurrentTabTime().catch(err => console.error('Error saving time on tab close:', err));
    currentTab = null;
    startTime = null;
  }
});

// Start tracking a tab
async function startTrackingTab(tabId) {
  try {
    const tab = await browser.tabs.get(tabId);

    // Get extension ID for comparison
    const extensionId = browser.runtime.id;
    const extensionUrl = browser.runtime.getURL('');

    // Skip system pages and extension pages
    if (!tab.url ||
        tab.url.startsWith('about:') ||
        tab.url.startsWith('moz-extension:') ||
        tab.url.startsWith('chrome-extension:') ||
        tab.url.startsWith('chrome:') ||
        tab.url.startsWith('edge:') ||
        tab.url.startsWith('file:') ||
        tab.url.startsWith(extensionUrl) ||
        tab.url.includes(extensionId)) {
      console.log('⏭️ Skipping internal/extension page:', tab.url);
      stopAutoSave();
      currentTab = null;
      startTime = null;
      return;
    }

    // Don't start tracking if browser window is not focused
    if (!isBrowserWindowFocused) {
      console.log('⏭️ Browser not focused - not starting tracking');
      stopAutoSave();
      currentTab = null;
      startTime = null;
      return;
    }

    currentTab = {
      tabId: tabId,
      url: tab.url,
      title: tab.title || 'Untitled'
    };
    startTime = Date.now();

    console.log('✅ Now tracking:', tab.title);

    // Start auto-save every 30 seconds while on this tab
    startAutoSave();
  } catch (error) {
    console.error('Error starting tracking:', error);
  }
}

// Start periodic auto-save (saves time every 10 seconds for real-time updates)
function startAutoSave() {
  // Clear any existing interval
  stopAutoSave();

  // Save every 10 seconds while on the same tab (for real-time dashboard updates)
  autoSaveInterval = setInterval(() => {
    if (currentTab && startTime && isBrowserWindowFocused) {
      const timeSpent = Date.now() - startTime;
      // Only save if we've been on this tab for at least 3 seconds
      if (timeSpent >= 3000) {
        console.log(`💾 Auto-saving ${Math.round(timeSpent / 1000)}s for: ${currentTab.title}`);
        saveCurrentTabTime(true).catch(err => console.error('Auto-save error:', err));
      }
    } else {
      // Stop auto-save if conditions are no longer met
      stopAutoSave();
    }
  }, 10 * 1000); // Every 10 seconds for real-time updates

  console.log('🔄 Auto-save started (every 10s)');
}

// Stop periodic auto-save
function stopAutoSave() {
  if (autoSaveInterval) {
    clearInterval(autoSaveInterval);
    autoSaveInterval = null;
    console.log('⏹️ Auto-save stopped');
  }
}

// Save time spent on current tab
// keepTracking: if true, continues tracking after save (for auto-save)
async function saveCurrentTabTime(keepTracking = false) {
  if (!currentTab || !startTime) {
    console.log('⏭️ Nothing to save (no current tab)');
    return;
  }

  // Store tab info before potentially setting currentTab to null
  const tabUrl = currentTab.url;
  const tabTitle = currentTab.title;
  const savedStartTime = startTime;

  // Get extension URL for comparison
  const extensionId = browser.runtime.id;
  const extensionUrl = browser.runtime.getURL('');

  // Double-check URL is not internal or extension page
  if (tabUrl.startsWith('about:') ||
      tabUrl.startsWith('moz-extension:') ||
      tabUrl.startsWith('chrome-extension:') ||
      tabUrl.startsWith('chrome:') ||
      tabUrl.startsWith('edge:') ||
      tabUrl.startsWith('file:') ||
      tabUrl.startsWith(extensionUrl) ||
      tabUrl.includes(extensionId)) {
    console.log('⏭️ Skipping save for internal/extension page:', tabUrl);
    currentTab = null;
    startTime = null;
    return;
  }

  // Don't save time if browser window is not focused
  if (!isBrowserWindowFocused) {
    console.log('⏭️ Browser not focused - not saving time');
    return;
  }

  const timeSpent = Date.now() - savedStartTime;

  // Must spend at least 1 second
  if (timeSpent < 1000) {
    console.log(`⏭️ Time too short (${timeSpent}ms), skipping`);
    return;
  }

  try {
    // Use local date, not UTC
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    const storage = await browser.storage.local.get(['dailyData', 'encryptedApiKey', 'apiProvider', 'apiUrl']);
    const dailyData = storage.dailyData;
    const apiProvider = storage.apiProvider;
    const apiUrl = storage.apiUrl;

    // Decrypt API key
    let apiKey = null;
    if (storage.encryptedApiKey) {
      apiKey = await decryptApiKey(storage.encryptedApiKey);
      console.log('🔐 API key decrypted successfully');
    }

    const data = dailyData || {};
    if (!data[today]) data[today] = {};

    const key = `${new URL(tabUrl).hostname}::${tabTitle}`;

    console.log(`📝 Saving dailyData with key: "${key}"`);
    console.log(`📅 Today: ${today}`);

    if (!data[today][key]) {
      data[today][key] = {
        url: tabUrl,
        title: tabTitle,
        domain: new URL(tabUrl).hostname,
        totalTime: 0,
        visits: 0,
        lastVisit: Date.now()
      };
    }

    data[today][key].totalTime += timeSpent;
    data[today][key].visits += 1;
    data[today][key].lastVisit = Date.now();

    // Track visit for hourly timeline
    const { visits } = await browser.storage.local.get('visits');
    const visitsList = visits || [];
    visitsList.push({
      url: tabUrl,
      title: tabTitle,
      domain: new URL(tabUrl).hostname,
      timestamp: savedStartTime,
      duration: timeSpent
    });

    // BATCH write - save both dailyData and visits in ONE storage call
    await browser.storage.local.set({
      dailyData: data,
      visits: visitsList
    });

    console.log(`💾 Saved ${Math.round(timeSpent/1000)}s for "${tabTitle}"`);
    console.log(`💾 DailyData now has ${Object.keys(data[today]).length} entries for today`);
    console.log(`📍 Visit logged (total visits: ${visitsList.length})`);

    // If this is an auto-save (keepTracking=true), reset startTime to continue tracking
    if (keepTracking && currentTab) {
      startTime = Date.now(); // Reset timer to continue tracking
      console.log('🔄 Timer reset - continuing to track this tab');
    }

    // Categorize ASYNCHRONOUSLY - don't block! Fire and forget.
    categorizeWithAI(tabUrl, tabTitle, apiKey, apiProvider, apiUrl).then(category => {
      // Add to browsing session for analysis (after categorization completes)
      browsingSession.push({
        url: tabUrl,
        title: tabTitle,
        domain: new URL(tabUrl).hostname,
        timestamp: savedStartTime,
        endTime: Date.now(),
        duration: timeSpent,
        category: category
      });

      // Keep only last 24 hours for analysis
      const oneDayAgo = Date.now() - (24 * 60 * 60 * 1000);
      browsingSession = browsingSession.filter(v => v.timestamp > oneDayAgo);

      // Analyze current browsing window (no notifications, just scoring)
      analyzeDistractionWindow().catch(err => {
        console.error('Error analyzing distraction:', err);
      });
    }).catch(err => {
      console.error('Error categorizing:', err);
      // Still add to session even if categorization fails
      browsingSession.push({
        url: tabUrl,
        title: tabTitle,
        domain: new URL(tabUrl).hostname,
        timestamp: savedStartTime,
        endTime: Date.now(),
        duration: timeSpent,
        category: 'Other'
      });
    });
  } catch (error) {
    console.error('Error saving time:', error);
  }
}

// Placeholder - no categorization method available
async function categorizeWithPuter(url, title, cats, key) {
  console.log(`🤖 Categorizing: ${title}`);
  console.log(`❌ No AI provider configured - cannot categorize`);

  // Don't save anything - let it fail
  throw new Error('No AI provider available');
}

// Helper function to call a specific AI model
async function callAIModel(modelConfig, prompt, apiKey) {
  const { provider, model, endpoint, headers, buildBody } = modelConfig;

  console.log(`📡 Trying ${provider} with model: ${model}...`);

  const requestHeaders = {
    'Content-Type': 'application/json',
    ...headers(apiKey)
  };

  const requestBody = buildBody(prompt, model);

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: requestHeaders,
    body: JSON.stringify(requestBody)
  });

  console.log(`📡 ${provider} response status: ${response.status}`);

  const data = await response.json();

  // Handle different error formats
  if (data.error) {
    const errorMsg = data.error.message || JSON.stringify(data.error);
    console.error(`❌ ${provider} error:`, errorMsg);
    throw new Error(`${provider}: ${errorMsg}`);
  }

  // Extract category based on provider response format
  let category = 'Other';

  if (provider === 'Groq' || provider === 'OpenAI' || provider === 'OpenRouter') {
    if (!data.choices || !data.choices[0]) {
      throw new Error(`${provider} returned empty response`);
    }
    category = data.choices[0].message.content.trim();
  } else if (provider === 'Anthropic') {
    if (!data.content || !data.content[0]) {
      throw new Error(`${provider} returned empty response`);
    }
    category = data.content[0].text.trim();
  } else if (provider === 'Google') {
    if (!data.candidates || !data.candidates[0]) {
      throw new Error(`${provider} returned empty response`);
    }
    category = data.candidates[0].content.parts[0].text.trim();
    category = category.replace(/\*\*/g, '').trim(); // Remove markdown
  }

  console.log(`✅ ${provider} returned: "${category}"`);
  return category;
}

// AI Categorization function with fallback
async function categorizeWithAI(url, title, apiKey, apiProvider, apiUrl) {
  const key = `${new URL(url).hostname}::${title}`;

  // Load categories first (outside try-catch so it's accessible in catch block)
  const { categories } = await browser.storage.local.get('categories');
  const cats = categories || {};

  try {

    // Already categorized? Skip
    if (cats[key]) {
      console.log(`⏭️ Already categorized: ${cats[key]}`);
      return cats[key];
    }

    console.log(`🤖 Categorizing: ${title}`);

    // Set as "Loading..." immediately so UI doesn't show "Other"
    cats[key] = 'Loading...';
    await browser.storage.local.set({ categories: cats });
    console.log(`⏳ Temporarily saved as "Loading..." while AI processes`);

    // Check if API key exists - if not, use simple domain-based categorization
    if (!apiKey) {
      console.log('⚠️ No API key - using domain-based categorization');
      const domain = new URL(url).hostname.toLowerCase();

      // Simple domain-based categorization
      let category = 'Other';
      if (domain.includes('leetcode') || domain.includes('hackerrank') || domain.includes('codeforces') ||
          domain.includes('codechef') || domain.includes('github') || domain.includes('gitlab') ||
          domain.includes('stackoverflow') || domain.includes('stackexchange')) {
        category = 'Productive';
      } else if (domain.includes('youtube') || domain.includes('netflix') || domain.includes('spotify') ||
                 domain.includes('twitch') || domain.includes('gaming')) {
        category = 'Entertainment';
      } else if (domain.includes('facebook') || domain.includes('twitter') || domain.includes('instagram') ||
                 domain.includes('reddit') || domain.includes('linkedin')) {
        category = 'Social Media';
      } else if (domain.includes('udemy') || domain.includes('coursera') || domain.includes('edx') ||
                 domain.includes('khanacademy') || domain.includes('freecodecamp')) {
        category = 'Education';
      } else if (domain.includes('amazon') || domain.includes('ebay') || domain.includes('shop')) {
        category = 'Shopping';
      } else if (domain.includes('news') || domain.includes('bbc') || domain.includes('cnn')) {
        category = 'News';
      }

      cats[key] = category;
      await browser.storage.local.set({ categories: cats });
      console.log(`✅ Categorized as "${category}" (domain-based)`);
      return category;
    }

    // Use Puter.js if no API provider is set (FREE!)
    if (!apiProvider || apiProvider === 'puter') {
      console.log(`🔑 Using provider: Puter.js (FREE)`);
      return await categorizeWithPuter(url, title, cats, key);
    }

    console.log(`🔑 Primary provider: ${apiProvider}`);
    console.log(`🔐 API key: [HIDDEN - ${apiKey.length} chars - encrypted in storage]`);

    const prompt = `Categorize this website into ONE category:

Website: ${title}
URL: ${url}

Categories: Productive, Education, Entertainment, Social Media, News, Shopping, Other

CRITICAL RULES:
- LeetCode/HackerRank/Codeforces/CodeChef = Productive
- Stack Overflow/GitHub/GitLab = Productive
- Coding practice/algorithms = Productive
- Tutorials/Courses = Education
- Videos/Games/Music = Entertainment
- Twitter/Facebook/Reddit = Social Media
- News sites = News
- Amazon/Shopping = Shopping
- Everything else = Other

Respond with EXACTLY ONE WORD from the categories above.`;

    // Define all available models with fallback order
    const modelConfigs = [
      // Groq - Fast and free
      {
        provider: 'Groq',
        model: 'llama-3.3-70b-versatile',
        endpoint: 'https://api.groq.com/openai/v1/chat/completions',
        headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
        buildBody: (prompt, model) => ({
          model,
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 10,
          temperature: 0.1
        })
      },
      // Google Gemini - Fast and free
      {
        provider: 'Google',
        model: 'gemini-2.5-flash',
        endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
        headers: (key) => ({ 'x-goog-api-key': key }),
        buildBody: (prompt) => ({
          contents: [{ parts: [{ text: prompt }] }]
        })
      },
      // OpenAI - Reliable fallback
      {
        provider: 'OpenAI',
        model: 'gpt-3.5-turbo',
        endpoint: 'https://api.openai.com/v1/chat/completions',
        headers: (key) => ({ 'Authorization': `Bearer ${key}` }),
        buildBody: (prompt, model) => ({
          model,
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 10
        })
      },
      // Anthropic Claude
      {
        provider: 'Anthropic',
        model: 'claude-3-5-sonnet-20241022',
        endpoint: 'https://api.anthropic.com/v1/messages',
        headers: (key) => ({
          'x-api-key': key,
          'anthropic-version': '2023-06-01'
        }),
        buildBody: (prompt, model) => ({
          model,
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 10
        })
      },
      // OpenRouter
      {
        provider: 'OpenRouter',
        model: 'meta-llama/llama-3.1-8b-instruct',
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        headers: (key) => ({
          'Authorization': `Bearer ${key}`,
          'HTTP-Referer': 'https://browsing-analytics.extension',
          'X-Title': 'Browsing Analytics Extension'
        }),
        buildBody: (prompt, model) => ({
          model,
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 10
        })
      }
    ];

    let category = 'Other';
    let lastError = null;

    // Try each model in order until one succeeds
    for (const config of modelConfigs) {
      try {
        category = await callAIModel(config, prompt, apiKey);
        console.log(`✅ Successfully categorized with ${config.provider}`);
        break; // Success! Stop trying other models
      } catch (error) {
        console.warn(`⚠️ ${config.provider} failed: ${error.message}`);
        lastError = error;
        // Continue to next model
      }
    }

    // If all models failed, throw the last error
    if (category === 'Other' && lastError) {
      console.error('❌ All AI models failed!');
      throw lastError;
    }

    console.log(`🔍 Raw AI response: "${category}"`);

    // Validate category
    const valid = ['Productive', 'Education', 'Entertainment', 'Social Media', 'News', 'Shopping', 'Other'];
    console.log(`🔍 Valid categories:`, valid);
    console.log(`🔍 Looking for match in: "${category}"`);

    const matched = valid.find(c => category.toLowerCase().includes(c.toLowerCase()));
    console.log(`🔍 Matched category: ${matched || 'NONE (defaulting to Other)'}`);

    category = matched || 'Other';

    // Save category
    cats[key] = category;
    await browser.storage.local.set({ categories: cats });

    console.log(`✅✅✅ FINAL: Categorized "${title}" as "${category}"`);
    console.log(`🔑 Saved with key: "${key}"`);
    console.log(`💾 Total categories in storage: ${Object.keys(cats).length}`);

    // Verify it was saved
    const verify = await browser.storage.local.get('categories');
    console.log(`✅ Verified category saved: ${verify.categories[key]}`);

    return category;

  } catch (error) {
    console.error('❌❌❌ AI CATEGORIZATION COMPLETELY FAILED ❌❌❌');
    console.error('Error message:', error.message);
    console.error('Error name:', error.name);
    // Never log stack trace (might contain API key in URL)
    console.error('🚨 URL:', url.replace(/key=[^&]+/, 'key=[HIDDEN]')); // Hide key if in URL
    console.error('🚨 Title:', title);
    console.error('🚨 Provider:', apiProvider);
    console.error('🚨 API Key configured:', !!apiKey);
    console.error('🚨 API Key length:', apiKey ? apiKey.length : 0);
    console.error('🚨 THIS MEANS YOUR API KEY HAS NO CREDITS OR IS INVALID!');
    console.error('🚨 Saving as "AI Error" to indicate technical issue');

    // Save as "AI Error" so user knows there was a problem
    cats[key] = 'AI Error';
    await browser.storage.local.set({ categories: cats });

    console.error('🚨 Check your API key at Settings!');
    return 'AI Error';
  }
}

// Hybrid Distraction Detection Algorithm
async function analyzeDistractionWindow() {
  try {
    if (browsingSession.length < 3) {
      return; // Need at least 3 visits
    }

    const now = Date.now();
    const windowStart = now - SLIDING_WINDOW;

    // Get visits in current window
    const windowVisits = browsingSession.filter(v => v.timestamp >= windowStart);

    if (windowVisits.length < 3) {
      return;
    }

    // Calculate behavioral signals
    const signals = calculateBehavioralSignals(windowVisits);

    // Calculate distraction score
    const score = calculateDistractionScore(signals);

    // Save the session analysis (no notification)
    const { distractionSessions } = await browser.storage.local.get('distractionSessions');
    const sessions = distractionSessions || [];

    // Only save if score is above threshold
    if (score >= DISTRACTION_THRESHOLD) {
      const session = {
        id: `session-${Date.now()}`,
        startTime: windowVisits[0].timestamp,
        endTime: windowVisits[windowVisits.length - 1].endTime,
        duration: windowVisits.reduce((sum, v) => sum + v.duration, 0),
        visits: windowVisits,
        signals: signals,
        score: score,
        detected: now
      };

      // Check if this is a new session (not overlapping with recent ones)
      const recentSession = sessions[sessions.length - 1];
      if (!recentSession || (session.startTime - recentSession.endTime) > (5 * 60 * 1000)) {
        sessions.push(session);
        await browser.storage.local.set({ distractionSessions: sessions });

        console.log(`📊 Distraction session recorded (Score: ${score.toFixed(2)})`);
        console.log(`Signals:`, signals);
      }
    }
  } catch (error) {
    console.error('Error analyzing distraction window:', error);
  }
}

// Calculate behavioral signals
// Old calculateBehavioralSignals removed - using new version below in weekly report section

// Calculate weighted distraction score
function calculateDistractionScore(signals) {
  const score =
    (1 - signals.productiveRatio) * SCORING_WEIGHTS.productiveRatio +
    signals.contextSwitching * SCORING_WEIGHTS.contextSwitching +
    signals.distractionStreak * SCORING_WEIGHTS.distractionStreak +
    signals.durationOnDistraction * SCORING_WEIGHTS.durationOnDistraction +
    signals.recoveryTime * SCORING_WEIGHTS.recoveryTime;

  return Math.min(Math.max(score, 0), 1); // Clamp between 0-1
}

// Generate Weekly Distraction Report (called on Sundays or manually)
async function generateWeeklyDistractionReport() {
  try {
    const { dailyData, categories, visits } = await browser.storage.local.get(['dailyData', 'categories', 'visits']);
    const data = dailyData || {};
    const cats = categories || {};
    const allVisits = visits || [];

    // Get last 7 days
    const last7Days = [];
    const sevenDaysAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);
    for (let i = 0; i < 7; i++) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      last7Days.push(dateStr);
    }

    // Filter visits from last 7 days
    const weeklyVisits = allVisits.filter(v => v.timestamp >= sevenDaysAgo);

    // Aggregate data from last 7 days
    let totalTime = 0;
    let productiveTime = 0;
    let distractionTime = 0;
    const siteData = {};
    const categoryTotals = {};
    const visitsByCategory = [];

    last7Days.forEach(dateStr => {
      const dayData = data[dateStr] || {};
      Object.entries(dayData).forEach(([key, entry]) => {
        // Build the same key format used when categorizing: hostname::title
        const categoryKey = `${entry.domain}::${entry.title}`;
        const category = cats[categoryKey] || 'Other';
        const time = entry.totalTime || 0;

        totalTime += time;

        // Track by category
        if (!categoryTotals[category]) {
          categoryTotals[category] = 0;
        }
        categoryTotals[category] += time;

        // Productive vs distraction
        if (category === 'Productive' || category === 'Education') {
          productiveTime += time;
        } else if (category === 'Entertainment' || category === 'Social Media') {
          distractionTime += time;
        }

        // Track individual sites
        const domain = entry.domain || new URL(entry.url).hostname;
        if (!siteData[domain]) {
          siteData[domain] = {
            domain: domain,
            title: entry.title,
            url: entry.url,
            category: category,
            totalTime: 0,
            visits: 0
          };
        }
        siteData[domain].totalTime += time;
        siteData[domain].visits += entry.visits || 1;
      });
    });

    // Categorize weekly visits for pattern detection
    weeklyVisits.forEach(visit => {
      const categoryKey = `${visit.domain}::${visit.title || 'Untitled'}`;
      const category = cats[categoryKey] || 'Other';
      visitsByCategory.push({
        ...visit,
        category: category
      });
    });

    // If no data, return a default report
    if (totalTime === 0) {
      console.log('📊 No browsing data for the past 7 days');
      const emptyReport = {
        totalTime: 0,
        productiveTime: 0,
        distractionTime: 0,
        totalDistractionTime: 0,
        avgSessionDuration: 0,
        productivityScore: 0,
        topDistractingSites: [],
        topProductiveSites: [],
        topAllSites: [],
        categoryBreakdown: {},
        weekRange: `${last7Days[6]} to ${last7Days[0]}`,
        generated: Date.now(),
        // Distraction algorithm results
        totalDistractionSessions: 0,
        peakDistractionTimes: [],
        commonPatterns: [],
        behavioralInsights: {
          productiveRatio: 0,
          contextSwitching: 0,
          distractionStreak: 0,
          durationOnDistraction: 0
        }
      };

      await browser.storage.local.set({ currentWeeklyReport: emptyReport });
      return emptyReport;
    }

    // Get top sites by time
    const allSites = Object.values(siteData).sort((a, b) => b.totalTime - a.totalTime);

    // Top distracting sites
    const topDistractingSites = allSites
      .filter(s => s.category === 'Entertainment' || s.category === 'Social Media')
      .slice(0, 5);

    // Top productive sites
    const topProductiveSites = allSites
      .filter(s => s.category === 'Productive' || s.category === 'Education')
      .slice(0, 5);

    // All top sites (for when categorization hasn't happened yet)
    const topAllSites = allSites.slice(0, 10);

    // Calculate productivity score (0-100)
    const productivityScore = totalTime > 0 ? Math.round((productiveTime / totalTime) * 100) : 0;

    // === DISTRACTION DETECTION ALGORITHM ===

    // 1. Detect distraction sessions (sequences of distracting sites)
    const distractionSessions = detectDistractionSessions(visitsByCategory);

    // 2. Find peak distraction times
    const peakDistractionTimes = findPeakDistractionTimes(visitsByCategory);

    // 3. Detect common browsing patterns
    const commonPatterns = detectBrowsingPatterns(visitsByCategory);

    // 4. Calculate behavioral signals
    const behavioralInsights = calculateBehavioralSignals(visitsByCategory, totalTime, productiveTime, distractionTime);

    // Build report
    const report = {
      totalTime: totalTime,
      productiveTime: productiveTime,
      distractionTime: distractionTime,
      totalDistractionTime: distractionTime,
      avgSessionDuration: Math.round(totalTime / Math.max(allSites.length, 1)),
      productivityScore: productivityScore,
      topDistractingSites: topDistractingSites,
      topProductiveSites: topProductiveSites,
      topAllSites: topAllSites,
      categoryBreakdown: categoryTotals,
      weekRange: `${last7Days[6]} to ${last7Days[0]}`,
      generated: Date.now(),
      // Distraction algorithm results
      totalDistractionSessions: distractionSessions.length,
      peakDistractionTimes: peakDistractionTimes,
      commonPatterns: commonPatterns,
      behavioralInsights: behavioralInsights
    };

    // Save report
    await browser.storage.local.set({ currentWeeklyReport: report });

    console.log('📊 Weekly report generated with distraction analysis:', report);

    return report;
  } catch (error) {
    console.error('Error generating weekly report:', error);
    throw error;
  }
}

// Helper: Detect distraction sessions
function detectDistractionSessions(visits) {
  const sessions = [];
  let currentSession = null;

  visits.forEach(visit => {
    const isDistraction = visit.category === 'Entertainment' || visit.category === 'Social Media';

    if (isDistraction) {
      if (!currentSession) {
        currentSession = {
          startTime: visit.timestamp,
          endTime: visit.timestamp + (visit.duration || 0),
          sites: [visit.domain],
          totalTime: visit.duration || 0
        };
      } else {
        // If less than 5 minutes gap, extend the session
        const gap = visit.timestamp - currentSession.endTime;
        if (gap < 5 * 60 * 1000) {
          currentSession.endTime = visit.timestamp + (visit.duration || 0);
          currentSession.totalTime += (visit.duration || 0);
          if (!currentSession.sites.includes(visit.domain)) {
            currentSession.sites.push(visit.domain);
          }
        } else {
          // Save current session and start new one
          sessions.push(currentSession);
          currentSession = {
            startTime: visit.timestamp,
            endTime: visit.timestamp + (visit.duration || 0),
            sites: [visit.domain],
            totalTime: visit.duration || 0
          };
        }
      }
    } else {
      // Productive visit - end current distraction session
      if (currentSession) {
        sessions.push(currentSession);
        currentSession = null;
      }
    }
  });

  // Add last session if exists
  if (currentSession) {
    sessions.push(currentSession);
  }

  return sessions;
}

// Helper: Find peak distraction times
function findPeakDistractionTimes(visits) {
  const hourCounts = {};

  visits.forEach(visit => {
    const isDistraction = visit.category === 'Entertainment' || visit.category === 'Social Media';
    if (isDistraction) {
      const hour = new Date(visit.timestamp).getHours();
      hourCounts[hour] = (hourCounts[hour] || 0) + 1;
    }
  });

  return Object.entries(hourCounts)
    .map(([hour, count]) => ({ hour: parseInt(hour), count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
}

// Helper: Detect common browsing patterns
function detectBrowsingPatterns(visits) {
  const patterns = {};

  for (let i = 0; i < visits.length - 1; i++) {
    const from = visits[i].domain;
    const to = visits[i + 1].domain;
    const gap = visits[i + 1].timestamp - visits[i].timestamp;

    // Only count if transition is within 2 minutes
    if (gap < 2 * 60 * 1000 && from !== to) {
      const pattern = `${from} → ${to}`;
      patterns[pattern] = (patterns[pattern] || 0) + 1;
    }
  }

  return Object.entries(patterns)
    .map(([pattern, count]) => ({ pattern, count }))
    .filter(p => p.count >= 2) // Only show patterns that happened at least twice
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
}

// Helper: Calculate behavioral signals
function calculateBehavioralSignals(visits, totalTime, productiveTime, distractionTime) {
  // 1. Productive ratio
  const productiveRatio = totalTime > 0 ? productiveTime / totalTime : 0;

  // 2. Context switching (how often you switch between sites)
  const totalHours = totalTime / (1000 * 60 * 60);
  const contextSwitching = totalHours > 0 ? Math.min(visits.length / totalHours / 30, 1) : 0; // Normalized to 30 switches/hour max

  // 3. Distraction streak (longest consecutive distraction time)
  let maxStreak = 0;
  let currentStreak = 0;
  visits.forEach(visit => {
    const isDistraction = visit.category === 'Entertainment' || visit.category === 'Social Media';
    if (isDistraction) {
      currentStreak += (visit.duration || 0);
      maxStreak = Math.max(maxStreak, currentStreak);
    } else {
      currentStreak = 0;
    }
  });
  const distractionStreak = totalTime > 0 ? Math.min(maxStreak / totalTime, 1) : 0;

  // 4. Duration on distractions
  const durationOnDistraction = totalTime > 0 ? distractionTime / totalTime : 0;

  return {
    productiveRatio,
    contextSwitching,
    distractionStreak,
    durationOnDistraction
  };
}

// Helper: Get top distracting sites
function getTopDistractingSites(sessions) {
  const siteTime = {};

  sessions.forEach(session => {
    session.visits.forEach(visit => {
      if (CATEGORY_WEIGHTS[visit.category] < 0) {
        if (!siteTime[visit.domain]) {
          siteTime[visit.domain] = {
            domain: visit.domain,
            totalTime: 0,
            visits: 0,
            category: visit.category
          };
        }
        siteTime[visit.domain].totalTime += visit.duration;
        siteTime[visit.domain].visits++;
      }
    });
  });

  return Object.values(siteTime)
    .sort((a, b) => b.totalTime - a.totalTime)
    .slice(0, 10);
}

// Helper: Get peak distraction times
function getPeakDistractionTimes(sessions) {
  const hourCounts = new Array(24).fill(0);

  sessions.forEach(session => {
    const hour = new Date(session.startTime).getHours();
    hourCounts[hour]++;
  });

  const peakHours = hourCounts
    .map((count, hour) => ({ hour, count }))
    .filter(h => h.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  return peakHours;
}

// Helper: Get common browsing patterns
function getCommonBrowsingPatterns(sessions) {
  const patterns = {};

  sessions.forEach(session => {
    // Extract sequences of 3 sites
    for (let i = 0; i < session.visits.length - 2; i++) {
      const pattern = [
        session.visits[i].domain,
        session.visits[i + 1].domain,
        session.visits[i + 2].domain
      ].join(' → ');

      patterns[pattern] = (patterns[pattern] || 0) + 1;
    }
  });

  return Object.entries(patterns)
    .map(([pattern, count]) => ({ pattern, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
}

// Helper: Aggregate behavioral signals
function aggregateBehavioralSignals(sessions) {
  const avgSignals = {
    productiveRatio: 0,
    contextSwitching: 0,
    distractionStreak: 0,
    durationOnDistraction: 0,
    recoveryTime: 0
  };

  sessions.forEach(session => {
    Object.keys(avgSignals).forEach(key => {
      avgSignals[key] += session.signals[key];
    });
  });

  Object.keys(avgSignals).forEach(key => {
    avgSignals[key] /= sessions.length;
  });

  return avgSignals;
}

// Check if it's Sunday and generate report
browser.alarms.create('weeklyReport', { periodInMinutes: 60 }); // Check every hour

browser.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'weeklyReport') {
    const now = new Date();

    // Convert to IST (UTC + 5:30)
    const istOffset = 5.5 * 60 * 60 * 1000; // IST offset in milliseconds
    const istTime = new Date(now.getTime() + istOffset);

    const day = istTime.getDay(); // 0 = Sunday, 6 = Saturday
    const hour = istTime.getHours();

    // Saturday at 11 PM IST (end of week)
    if (day === 6 && hour === 23) {
      console.log('⏰ Saturday 11 PM IST - Generating weekly report');
      await generateWeeklyDistractionReport();
    }
  }
});

// Delete all code below this line - old duplicate code
/*
async function categorizeWebsite(url, title, config) {
  try {
    const domain = new URL(url).hostname;
    const fullUrl = url;

    // Create unique key based on URL + title for content-specific categorization
    const contentKey = `${domain}::${title}`;

    // Check if already categorized for THIS SPECIFIC CONTENT
    const storage = await browser.storage.local.get('categories');
    const categories = storage.categories || {};

    if (categories[contentKey]) {
      console.log(`✓ Already categorized: "${title}" as ${categories[contentKey]}`);
      return; // Already categorized
    }

    console.log(`🤖 Asking AI to categorize: "${title}" from ${domain}`);

    if (!config.apiKey) {
      console.error('❌ No API key provided!');
      return;
    }

    const apiKey = config.apiKey;
    const apiProvider = config.apiProvider || 'openai';
    const customUrl = config.apiUrl;

    // Enhanced prompt - SPECIFIC INSTRUCTIONS FOR CODING SITES!
    const categorizationPrompt = `Categorize this webpage content accurately.

CONTENT:
Title: "${title}"
URL: ${fullUrl}
Domain: ${domain}

CATEGORIES & RULES:

**Productive** = Coding practice sites (LeetCode, HackerRank), work tools (Slack, Trello), code repos (GitHub, GitLab), technical Q&A (Stack Overflow), productivity apps (Notion)

**Education** = Online courses (Udemy, Coursera), video tutorials, documentation (MDN, React docs), educational blogs

**Entertainment** = Streaming (Netflix, Disney+), gaming, music, funny videos, sports for fun, movies/TV

**Social Media** = Social networks (Facebook, Twitter, Instagram), messaging, casual forums/Reddit

**News** = News sites (CNN, BBC, TechCrunch), breaking news, current events

**Shopping** = E-commerce (Amazon, eBay), online stores, shopping sites

**Other** = ONLY if truly none fit

CRITICAL RULES:
- LeetCode/HackerRank/Codeforces = Productive
- Stack Overflow = Productive
- GitHub = Productive
- Choose the BEST matching category
- Use "Other" only for truly unclassifiable content

EXAMPLES:
"Count Subarrays - LeetCode" → Productive
"Two Sum - LeetCode" → Productive
"Stack Overflow - Fix error" → Productive
"GitHub repo" → Productive
"Python Tutorial" → Education
"Funny Cats" → Entertainment
"Random blog" → Other

Respond with EXACTLY ONE WORD: Productive, Education, Entertainment, Social Media, News, Shopping, or Other`;

    let apiUrl, headers, body;

    // Configure based on provider
    if (apiProvider === 'openai') {
      apiUrl = 'https://api.openai.com/v1/chat/completions';
      headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      };
      body = {
        model: 'gpt-4o-mini',
        messages: [{
          role: 'system',
          content: 'You are a precise categorization AI. You must categorize web content accurately. LeetCode = Productive, Stack Overflow = Productive, GitHub = Productive, YouTube tutorials = Education, YouTube entertainment = Entertainment. Respond with ONLY the category name.'
        }, {
          role: 'user',
          content: categorizationPrompt
        }],
        max_tokens: 10,
        temperature: 0
      };
    } else if (apiProvider === 'anthropic') {
      apiUrl = 'https://api.anthropic.com/v1/messages';
      headers = {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      };
      body = {
        model: 'claude-3-haiku-20240307',
        max_tokens: 10,
        temperature: 0,
        messages: [{
          role: 'user',
          content: categorizationPrompt
        }],
        system: 'You are a precise categorization AI. LeetCode = Productive, Stack Overflow = Productive, GitHub = Productive. Respond with ONLY the category name.'
      };
    } else if (apiProvider === 'google') {
      apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent?key=${apiKey}`;
      headers = {
        'Content-Type': 'application/json'
      };
      body = {
        contents: [{
          parts: [{
            text: categorizationPrompt
          }]
        }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 10
        }
      };
    } else {
      // Custom provider
      apiUrl = customUrl;
      headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      };
      body = {
        messages: [{
          role: 'user',
          content: categorizationPrompt
        }],
        max_tokens: 20
      };
    }

    console.log(`📡 Sending request to ${apiProvider}...`);

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`❌ API Error (${response.status}):`, errorText);
      throw new Error(`API returned ${response.status}: ${errorText}`);
    }

    const data = await response.json();
    console.log('📥 AI Response:', data);
    let category = 'Other';

    // Parse response based on provider
    if (apiProvider === 'openai' || apiProvider === 'other') {
      category = data.choices?.[0]?.message?.content?.trim();
    } else if (apiProvider === 'anthropic') {
      category = data.content?.[0]?.text?.trim();
    } else if (apiProvider === 'google') {
      category = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    }

    // Clean up the category (remove any extra text, punctuation, newlines)
    category = category.split('\n')[0].split('.')[0].split(',')[0].trim();

    console.log(`🔍 AI raw response: "${category}"`);

    // Validate category is one of the 7 allowed categories
    const validCategories = ['Productive', 'Education', 'Entertainment', 'Social Media', 'News', 'Shopping', 'Other'];
    const matchedCategory = validCategories.find(c => category.toLowerCase().includes(c.toLowerCase()));

    if (matchedCategory) {
      category = matchedCategory;
      console.log(`✅ Matched category: ${category}`);
    } else {
      // If AI returned invalid response, default to Other
      console.warn(`⚠️ AI returned invalid "${category}", defaulting to Other`);
      category = 'Other';
    }

    // Store with content-specific key (URL + title)
    const storage = await browser.storage.local.get('categories');
    const categories = storage.categories || {};
    categories[contentKey] = category;
    await browser.storage.local.set({ categories });

    console.log(`✅✅✅ SAVED: "${title}" → ${category}`);
  } catch (error) {
    console.error('❌❌❌ Error categorizing website:', error);
    console.error('Stack trace:', error.stack);
    // NO FALLBACK! If AI fails, don't categorize at all
    console.error('⚠️ Categorization failed - will retry on next visit');
  }
}
*/
