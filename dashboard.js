// Chrome compatibility: Polyfill for browser API
if (typeof browser === "undefined") {
  var browser = chrome;
}

// IMMEDIATELY check and apply theme - MUST run before DOMContentLoaded
(function() {
  const html = document.documentElement;
  const isDark = localStorage.getItem('browsing-analytics-theme') === 'dark';

  if (isDark) {
    html.className = 'dark-theme theme-ready';
  } else {
    html.className = 'theme-ready';
  }
})();

// HTML escape helper to prevent XSS
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

let trendChart = null;
let categoryChart = null;
let selectedDate = null;
let currentPage = 1;
let itemsPerPage = 10;
let allSites = []; // Store all sites for pagination
let originalSites = []; // Keep original unfiltered sites

document.addEventListener('DOMContentLoaded', async () => {
  // Load saved theme
  const savedTheme = localStorage.getItem('browsing-analytics-theme') || 'light';
  if (savedTheme === 'dark') {
    document.body.classList.add('dark-mode');
    document.getElementById('themeToggle').textContent = '☀️ Light Mode';
  }

  // Check if we should load demo data
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('demo') === 'true') {
    await loadDemoData();
  } else {
    await loadDashboardData();
  }

  // Settings button - open onboarding page
  document.getElementById('settingsBtn').addEventListener('click', () => {
    window.open(browser.runtime.getURL('onboarding.html'), '_blank');
  });

  // Theme toggle
  document.getElementById('themeToggle').addEventListener('click', () => {
    const isDark = !document.body.classList.contains('dark-mode');

    document.body.classList.toggle('dark-mode');
    document.documentElement.classList.toggle('dark-theme');

    document.getElementById('themeToggle').textContent = isDark ? '☀️ Light Mode' : '🌙 Dark Mode';
    localStorage.setItem('browsing-analytics-theme', isDark ? 'dark' : 'light');
  });

  document.getElementById('refreshData').addEventListener('click', loadDashboardData);
  document.getElementById('exportData').addEventListener('click', exportData);
  document.getElementById('searchSites').addEventListener('input', filterTable);
  document.getElementById('filterCategory').addEventListener('change', filterTable);
  document.getElementById('dateSelector').addEventListener('change', (e) => {
    const daysAgo = parseInt(e.target.value);
    // Clear search and filter when changing dates
    document.getElementById('searchSites').value = '';
    document.getElementById('filterCategory').value = 'all';
    currentPage = 1; // Reset to first page
    loadDashboardData(daysAgo);
  });

  // Pagination controls
  document.getElementById('prevPage').addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage--;
      renderTablePage();
    }
  });

  document.getElementById('nextPage').addEventListener('click', () => {
    const totalPages = Math.ceil(allSites.length / itemsPerPage);
    if (currentPage < totalPages) {
      currentPage++;
      renderTablePage();
    }
  });

  // Weekly report button click - open modal
  document.getElementById('weeklyReportBtn').addEventListener('click', showWeeklyReportModal);
});

// Date selector removed - now showing all 7 days on chart

async function loadDashboardData() {
  // First, save current tab time immediately (so dashboard shows latest data)
  try {
    await browser.runtime.sendMessage({ action: 'saveCurrent' });
    console.log('✅ Saved current tab before loading dashboard');
  } catch (err) {
    console.log('ℹ️ No current tab to save (might be on internal page)');
  }

  // Small delay to ensure storage is updated
  await new Promise(resolve => setTimeout(resolve, 100));

  const storage = await browser.storage.local.get(['dailyData', 'categories', 'visits', 'currentWeeklyReport']);
  let dailyData = storage.dailyData || {};
  const categories = storage.categories || {};
  const visits = storage.visits || [];
  const weeklyReport = storage.currentWeeklyReport || null;

  console.log('📊 Dashboard loading...');
  console.log('📅 Daily data:', dailyData);
  console.log('🏷️ Categories:', categories);
  console.log('📈 Total category entries:', Object.keys(categories).length);

  // Check if we should show the weekly report button
  await checkReportWindow();

  // Get the selected date (default: today) - use local date, not UTC
  const daysAgo = parseInt(document.getElementById('dateSelector')?.value || 0);
  const selectedDate = new Date();
  selectedDate.setDate(selectedDate.getDate() - daysAgo);
  const dateStr = `${selectedDate.getFullYear()}-${String(selectedDate.getMonth() + 1).padStart(2, '0')}-${String(selectedDate.getDate()).padStart(2, '0')}`;
  const selectedDayData = dailyData[dateStr] || {};

  console.log('📅 Selected date:', dateStr);
  console.log('📅 Selected day data:', selectedDayData);
  console.log('📅 Selected day keys:', Object.keys(selectedDayData));

  // Update header subtitle to show selected date
  const subtitleEl = document.querySelector('.header-subtitle');
  if (subtitleEl) {
    if (daysAgo === 0) {
      subtitleEl.textContent = 'Your browsing insights for today';
    } else if (daysAgo === 1) {
      subtitleEl.textContent = 'Your browsing insights for yesterday';
    } else {
      const dateOptions = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
      const formattedDate = selectedDate.toLocaleDateString('en-US', dateOptions);
      subtitleEl.textContent = `Your browsing insights for ${formattedDate}`;
    }
  }

  // Calculate metrics for selected day only
  calculateDayMetrics(selectedDayData, categories);

  // Generate hourly timeline chart for selected day
  generateHourlyTimelineChart(selectedDayData, categories, visits, dateStr);

  // Generate category distribution for selected day
  generateCategoryChart(selectedDayData, categories);

  // Populate table for selected day
  populateSitesTable(selectedDayData, categories);

  // Generate timeline for selected day
  const selectedDayVisits = visits.filter(v => {
    const vDate = new Date(v.timestamp);
    const visitDateStr = `${vDate.getFullYear()}-${String(vDate.getMonth() + 1).padStart(2, '0')}-${String(vDate.getDate()).padStart(2, '0')}`;
    return visitDateStr === dateStr;
  });
  generateTimeline(selectedDayVisits);
}

function calculateDayMetrics(dayData, categories) {
  let totalTime = 0;
  let productiveTime = 0;
  let entertainmentTime = 0;
  const uniqueSites = new Set();

  // Calculate metrics for the selected day only
  Object.entries(dayData).forEach(([key, data]) => {
    totalTime += data.totalTime;
    const domain = data.domain || key.split('::')[0] || key;
    uniqueSites.add(domain);

    const category = categories[key];
    // Skip sites that are still being categorized
    if (category === 'Loading...') {
      return;
    }
    // Treat "AI Error" as "Other" for calculations
    if (category === 'Productive' || category === 'Education') {
      productiveTime += data.totalTime;
    } else if (category === 'Entertainment') {
      entertainmentTime += data.totalTime;
    }
  });

  // Display metrics
  const hours = Math.floor(totalTime / (1000 * 60 * 60));
  const minutes = Math.floor((totalTime % (1000 * 60 * 60)) / (1000 * 60));
  document.getElementById('totalTime').textContent = `${hours}h ${minutes}m`;

  const productivePercent = totalTime > 0 ? Math.round((productiveTime / totalTime) * 100) : 0;
  document.getElementById('productivePercent').textContent = `${productivePercent}%`;

  const entertainmentPercent = totalTime > 0 ? Math.round((entertainmentTime / totalTime) * 100) : 0;
  document.getElementById('entertainmentPercent').textContent = `${entertainmentPercent}%`;

  document.getElementById('uniqueSites').textContent = uniqueSites.size;
}

function generateHourlyTimelineChart(dayData, categories, visits, dateStr) {
  const ctx = document.getElementById('trendChart').getContext('2d');

  console.log('📊 Generating hourly timeline chart for', dateStr);

  // Dynamically discover all unique categories from the data (exclude AI Error and Loading)
  const uniqueCategories = new Set();
  Object.values(categories).forEach(cat => {
    if (cat && cat !== 'Loading...' && cat !== 'AI Error' && cat !== '⚠️ AI Error') {
      uniqueCategories.add(cat);
    }
  });

  console.log('📊 Unique categories found:', Array.from(uniqueCategories));

  // Create 24-hour buckets dynamically for each category
  const hourlyData = {};
  uniqueCategories.forEach(cat => {
    hourlyData[cat.toLowerCase()] = new Array(24).fill(0);
  });

  // Always have "Other" as fallback
  if (!hourlyData.other) {
    hourlyData.other = new Array(24).fill(0);
  }

  // Process visits to distribute time into hourly buckets
  const dayVisits = visits.filter(v => {
    const vDate = new Date(v.timestamp);
    const visitDateStr = `${vDate.getFullYear()}-${String(vDate.getMonth() + 1).padStart(2, '0')}-${String(vDate.getDate()).padStart(2, '0')}`;
    return visitDateStr === dateStr;
  });

  console.log(`📊 Found ${dayVisits.length} visits for ${dateStr}`);

  dayVisits.forEach(visit => {
    const hour = new Date(visit.timestamp).getHours();
    const key = `${visit.domain}::${visit.title}`;
    let category = categories[key] || 'Other';

    // Skip "Loading..." and "AI Error" - don't show them in charts
    if (category === 'Loading...' || category === 'AI Error' || category === '⚠️ AI Error') {
      console.log(`⏭️ Skipping AI Error/Loading for chart: ${key}`);
      return;
    }

    const categoryLower = category.toLowerCase();
    const timeInHours = (visit.duration || 0) / (1000 * 60 * 60); // Convert ms to hours

    if (hourlyData[categoryLower] !== undefined) {
      hourlyData[categoryLower][hour] += timeInHours;
    } else {
      hourlyData.other[hour] += timeInHours;
    }
  });

  // Create hour labels (12am, 1am, 2am, ..., 11pm)
  const hourLabels = [];
  for (let i = 0; i < 24; i++) {
    const hour = i === 0 ? '12am' : i < 12 ? `${i}am` : i === 12 ? '12pm' : `${i-12}pm`;
    hourLabels.push(hour);
  }

  console.log('📊 Hourly data:', hourlyData);

  if (trendChart) trendChart.destroy();

  // Color mapping for categories
  const categoryColors = {
    'productive': { bg: 'rgba(16, 185, 129, 0.9)', border: '#10b981' },
    'education': { bg: 'rgba(59, 130, 246, 0.9)', border: '#3b82f6' },
    'entertainment': { bg: 'rgba(245, 158, 11, 0.9)', border: '#f59e0b' },
    'social media': { bg: 'rgba(236, 72, 153, 0.9)', border: '#ec4899' },
    'news': { bg: 'rgba(99, 102, 241, 0.9)', border: '#6366f1' },
    'shopping': { bg: 'rgba(139, 92, 246, 0.9)', border: '#8b5cf6' },
    'gaming': { bg: 'rgba(168, 85, 247, 0.9)', border: '#a855f7' },
    'finance': { bg: 'rgba(20, 184, 166, 0.9)', border: '#14b8a6' },
    'health': { bg: 'rgba(244, 63, 94, 0.9)', border: '#f43f5e' },
    'technology': { bg: 'rgba(14, 165, 233, 0.9)', border: '#0ea5e9' },
    'sports': { bg: 'rgba(132, 204, 22, 0.9)', border: '#84cc16' },
    'other': { bg: 'rgba(107, 114, 128, 0.9)', border: '#6b7280' }
  };

  // Dynamically generate datasets from hourlyData
  const datasets = Object.keys(hourlyData).map(categoryLower => {
    const categoryName = categoryLower.charAt(0).toUpperCase() + categoryLower.slice(1);
    let colors = categoryColors[categoryLower];

    // Generate color for unknown categories
    if (!colors) {
      const hue = (categoryLower.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0) * 137.5) % 360;
      colors = {
        bg: `hsla(${hue}, 70%, 60%, 0.9)`,
        border: `hsl(${hue}, 70%, 50%)`
      };
    }

    return {
      label: categoryName,
      data: hourlyData[categoryLower],
      backgroundColor: colors.bg,
      borderColor: colors.border,
      borderWidth: 0
    };
  });

  console.log('📊 Generated datasets:', datasets.length);

  trendChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: hourLabels,
      datasets: datasets
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: {
          position: 'top',
          labels: {
            padding: 10,
            font: { size: 11 },
            usePointStyle: true,
            boxWidth: 12
          }
        },
        tooltip: {
          mode: 'index',
          intersect: false,
          callbacks: {
            label: function(context) {
              const hours = parseFloat(context.parsed.y);
              const mins = Math.round((hours % 1) * 60);
              const h = Math.floor(hours);
              if (h === 0 && mins === 0) return null; // Hide 0 values
              return `${context.dataset.label}: ${h}h ${mins}m`;
            },
            title: function(context) {
              const hour = context[0].label;
              return `Hour: ${hour}`;
            },
            footer: function(context) {
              let total = 0;
              context.forEach(item => {
                total += parseFloat(item.parsed.y);
              });
              const h = Math.floor(total);
              const m = Math.round((total % 1) * 60);
              return `Total: ${h}h ${m}m`;
            }
          }
        }
      },
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          ticks: {
            font: { size: 10 },
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 12
          }
        },
        y: {
          stacked: true,
          beginAtZero: true,
          grid: { color: 'rgba(0, 0, 0, 0.05)' },
          title: {
            display: true,
            text: 'Time Spent',
            font: { size: 12, weight: 'bold' }
          },
          ticks: {
            callback: function(value) {
              if (value === 0) return '0';
              if (value < 1) return Math.round(value * 60) + 'm';
              return Math.floor(value) + 'h';
            }
          }
        }
      }
    }
  });
}

function generateCategoryChart(dayData, categories) {
  const ctx = document.getElementById('categoryChart').getContext('2d');

  const categoryTimes = {};

  console.log('🎨 Generating category chart...');
  console.log('🎨 Day data entries:', Object.keys(dayData).length);
  console.log('🎨 Day data keys:', Object.keys(dayData));
  console.log('🎨 Categories keys:', Object.keys(categories));
  console.log('🎨 Full categories object:', categories);

  Object.entries(dayData).forEach(([key, data]) => {
    // Each page/video gets its own AI-determined category (NO fallback!)
    const category = categories[key];
    console.log(`🎨 Checking key: "${key}"`);
    console.log(`🎨   → Category found: "${category}"`);
    console.log(`🎨   → Exact match exists: ${categories.hasOwnProperty(key)}`);

    // Skip AI Error and Loading - don't show them in pie chart
    if (category === 'Loading...' || category === 'AI Error' || category === '⚠️ AI Error') {
      console.log(`⏭️ Skipping AI Error/Loading for pie chart: ${key}`);
      return;
    }

    if (category) {
      categoryTimes[category] = (categoryTimes[category] || 0) + data.totalTime;
    } else {
      console.log(`⚠️ NO CATEGORY for key: "${key}"`);
      console.log(`⚠️ Available category keys:`, Object.keys(categories));
    }
  });

  console.log('🎨 Final category times:', categoryTimes);

  const categoryColors = {
    'Productive': '#10b981',
    'Education': '#3b82f6',
    'Entertainment': '#f59e0b',
    'Social Media': '#ec4899',
    'News': '#6366f1',
    'Shopping': '#8b5cf6',
    'Gaming': '#a855f7',
    'Finance': '#14b8a6',
    'Health': '#f43f5e',
    'Technology': '#0ea5e9',
    'Sports': '#84cc16',
    'Other': '#6b7280'
  };

  // Generate colors for categories not in the predefined list
  const categoryColorMap = {};
  Object.keys(categoryTimes).forEach((cat, index) => {
    if (categoryColors[cat]) {
      categoryColorMap[cat] = categoryColors[cat];
    } else {
      // Generate a color based on hash of category name for consistency
      const hue = (cat.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0) * 137.5) % 360;
      categoryColorMap[cat] = `hsl(${hue}, 70%, 60%)`;
    }
  });

  if (categoryChart) categoryChart.destroy();

  // If no data, show a placeholder
  if (Object.keys(categoryTimes).length === 0) {
    console.log('⚠️ No category data to display');
    categoryChart = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['No Data Yet'],
        datasets: [{
          data: [1],
          backgroundColor: ['#e5e7eb']
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        plugins: {
          legend: { position: 'bottom' },
          tooltip: { enabled: false }
        }
      }
    });
    return;
  }

  categoryChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: Object.keys(categoryTimes),
      datasets: [{
        data: Object.values(categoryTimes).map(t => (t / (1000 * 60 * 60)).toFixed(2)),
        backgroundColor: Object.keys(categoryTimes).map(c => categoryColorMap[c]),
        borderWidth: 2,
        borderColor: '#ffffff'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            padding: 15,
            font: { size: 12 },
            usePointStyle: true
          }
        },
        tooltip: {
          callbacks: {
            label: function(context) {
              const hours = parseFloat(context.parsed);
              const mins = Math.round((hours % 1) * 60);
              const h = Math.floor(hours);
              const label = context.label || '';
              const total = context.dataset.data.reduce((a, b) => parseFloat(a) + parseFloat(b), 0);
              const percentage = ((hours / total) * 100).toFixed(1);
              return `${label}: ${h}h ${mins}m (${percentage}%)`;
            }
          }
        }
      }
    }
  });
}

function populateSitesTable(dayData, categories) {
  // Store all sites globally for pagination
  originalSites = Object.entries(dayData)
    .map(([key, data]) => {
      let category = categories[key] || 'Other';
      // Show "Loading..." in the table so users know AI is processing
      // (but treat it as uncategorized for filtering purposes)
      return {
        key: key,
        domain: data.domain || key.split('::')[0] || key,
        category: category, // Can be "Loading..." temporarily
        time: data.totalTime,
        visits: data.visits,
        lastVisit: data.lastVisit,
        title: data.title,
        isContentSpecific: key.includes('::'),
        isCategorized: categories[key] !== undefined && category !== 'Loading...'
      };
    })
    .sort((a, b) => b.time - a.time);

  // Initially, allSites is same as originalSites
  allSites = [...originalSites];

  // Reset to first page when data changes
  currentPage = 1;

  // Render the first page
  renderTablePage();
}

function renderTablePage() {
  const tbody = document.getElementById('sitesTableBody');
  tbody.innerHTML = '';

  // Calculate pagination
  const totalPages = Math.ceil(allSites.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const sitesToShow = allSites.slice(startIndex, endIndex);

  const fragment = document.createDocumentFragment();

  sitesToShow.forEach(site => {
    const hours = Math.floor(site.time / (1000 * 60 * 60));
    const minutes = Math.floor((site.time % (1000 * 60 * 60)) / (1000 * 60));
    const timeStr = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;

    const lastVisitDate = new Date(site.lastVisit).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    const displayTitle = site.isContentSpecific ? site.title : site.domain;
    const displaySubtitle = site.isContentSpecific ? site.domain : '';

    const tr = document.createElement('tr');
    tr.setAttribute('data-category', site.category);
    tr.setAttribute('data-domain', site.domain);
    tr.setAttribute('data-key', site.key);

    // Site cell
    const td1 = document.createElement('td');
    const siteCell = document.createElement('div');
    siteCell.className = 'site-cell';
    const favicon = document.createElement('div');
    favicon.className = 'site-favicon';
    favicon.textContent = site.isContentSpecific ? '📄' : '🌐';
    const siteInfo = document.createElement('div');
    const siteDomain = document.createElement('div');
    siteDomain.className = 'site-domain';
    siteDomain.textContent = displayTitle;
    siteInfo.appendChild(siteDomain);
    if (displaySubtitle) {
      const siteTitle = document.createElement('div');
      siteTitle.className = 'site-title';
      siteTitle.textContent = displaySubtitle;
      siteInfo.appendChild(siteTitle);
    }
    siteCell.appendChild(favicon);
    siteCell.appendChild(siteInfo);
    td1.appendChild(siteCell);

    // Category cell
    const td2 = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `category-badge category-${site.category.toLowerCase().replace(' ', '-')}`;
    badge.textContent = site.category;
    td2.appendChild(badge);

    // Time cell
    const td3 = document.createElement('td');
    td3.className = 'time-cell';
    td3.textContent = timeStr;

    // Visits cell
    const td4 = document.createElement('td');
    td4.className = 'visits-cell';
    td4.textContent = site.visits;

    // Date cell
    const td5 = document.createElement('td');
    td5.className = 'date-cell';
    td5.textContent = lastVisitDate;

    tr.appendChild(td1);
    tr.appendChild(td2);
    tr.appendChild(td3);
    tr.appendChild(td4);
    tr.appendChild(td5);

    fragment.appendChild(tr);
  });

  tbody.appendChild(fragment);

  // Update pagination controls
  document.getElementById('pageInfo').textContent = `Page ${currentPage} of ${totalPages}`;
  document.getElementById('prevPage').disabled = currentPage === 1;
  document.getElementById('nextPage').disabled = currentPage === totalPages || totalPages === 0;
}

function generateTimeline(visits) {
  const container = document.getElementById('timelineContainer');
  container.textContent = '';

  const recentVisits = visits.slice(-50).reverse();
  const fragment = document.createDocumentFragment();

  recentVisits.forEach(visit => {
    const time = new Date(visit.timestamp).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    const domain = new URL(visit.url).hostname;

    const item = document.createElement('div');
    item.className = 'timeline-item';

    const timeDiv = document.createElement('div');
    timeDiv.className = 'timeline-time';
    timeDiv.textContent = time;

    const content = document.createElement('div');
    content.className = 'timeline-content';

    const domainDiv = document.createElement('div');
    domainDiv.className = 'timeline-domain';
    domainDiv.textContent = domain;

    const titleDiv = document.createElement('div');
    titleDiv.className = 'timeline-title';
    titleDiv.textContent = visit.title;

    content.appendChild(domainDiv);
    content.appendChild(titleDiv);
    item.appendChild(timeDiv);
    item.appendChild(content);

    fragment.appendChild(item);
  });

  container.appendChild(fragment);
}

function filterTable() {
  const searchTerm = document.getElementById('searchSites').value.toLowerCase();
  const filterCategory = document.getElementById('filterCategory').value;

  // If no filters, show all original sites
  if (!searchTerm && filterCategory === 'all') {
    allSites = [...originalSites];
    currentPage = 1;
    renderTablePage();
    return;
  }

  // Filter originalSites array based on search and category
  allSites = originalSites.filter(site => {
    const matchesSearch = !searchTerm || site.domain.toLowerCase().includes(searchTerm) || (site.title && site.title.toLowerCase().includes(searchTerm));
    const matchesCategory = filterCategory === 'all' || site.category === filterCategory;
    return matchesSearch && matchesCategory;
  });

  // Reset to first page when filtering
  currentPage = 1;
  renderTablePage();
}

async function exportData() {
  const storage = await browser.storage.local.get(['timeData', 'categories', 'visits']);

  const exportObj = {
    exportDate: new Date().toISOString(),
    timeData: storage.timeData || {},
    categories: storage.categories || {},
    visits: storage.visits || []
  };

  const dataStr = JSON.stringify(exportObj, null, 2);
  const blob = new Blob([dataStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = `browsing-analytics-${Date.now()}.json`;
  a.click();

  URL.revokeObjectURL(url);
}

// Check if we're in the 24-hour window (Saturday 11 PM IST to Sunday 11 PM IST)
function isReportAvailableWindow() {
  const now = new Date();

  // Convert to IST (UTC + 5:30)
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istTime = new Date(now.getTime() + istOffset);

  const day = istTime.getDay(); // 0 = Sunday, 6 = Saturday
  const hour = istTime.getHours();

  // Saturday 11 PM onwards (23:00 - 23:59)
  if (day === 6 && hour >= 23) {
    return true;
  }

  // All of Sunday (00:00 - 22:59)
  if (day === 0 && hour < 23) {
    return true;
  }

  return false;
}

// Check if we're in report window and show button
async function checkReportWindow() {
  const weeklyReportBtn = document.getElementById('weeklyReportBtn');
  const inWindow = isReportAvailableWindow();

  if (inWindow) {
    weeklyReportBtn.style.display = 'inline-block';
    console.log('📊 In report window (Sat 11PM - Sun 11PM IST) - showing Report button');
  } else {
    weeklyReportBtn.style.display = 'none';
    console.log('📊 Not in report window - hiding Report button');
  }
}

// Show weekly report modal
async function showWeeklyReportModal() {
  const modal = document.getElementById('reportModal');
  const reportContent = document.getElementById('reportContent');
  const closeBtn = document.getElementById('closeReportModal');

  // Show modal with loading spinner
  modal.style.display = 'flex';
  reportContent.innerHTML = `
    <div class="loading-spinner">
      <div class="spinner"></div>
      <p>Generating your weekly report...</p>
    </div>
  `;

  // Close modal handler
  closeBtn.onclick = () => {
    modal.style.display = 'none';
  };

  // Close on background click
  modal.onclick = (e) => {
    if (e.target === modal) {
      modal.style.display = 'none';
    }
  };

  // Generate or load report
  try {
    // First, save current tab to ensure latest data is included
    try {
      await browser.runtime.sendMessage({ action: 'saveCurrent' });
      console.log('✅ Saved current tab before generating report');
    } catch (err) {
      console.log('ℹ️ No current tab to save');
    }

    // Small delay to ensure storage is updated
    await new Promise(resolve => setTimeout(resolve, 100));

    // Always generate fresh report to get latest data
    console.log('📊 Generating fresh weekly report...');
    const response = await browser.runtime.sendMessage({ action: 'generateWeeklyReport' });

    if (!response || !response.success) {
      throw new Error(response?.error || 'Failed to generate report');
    }

    const report = response.report;
    console.log('✅ Report generated successfully');

    // Display the report
    // Using innerHTML for report content - all dynamic values are escaped via escapeHtml()
    // Data source is trusted (extension's own storage, not user input from web)
    reportContent.innerHTML = createWeeklyReportHTML(report);
  } catch (error) {
    console.error('❌ Error loading report:', error);
    reportContent.innerHTML = `
      <div style="text-align: center; padding: 60px 20px;">
        <div style="font-size: 48px; margin-bottom: 16px;">⚠️</div>
        <h3 style="margin-bottom: 8px; color: #ef4444;">Failed to Generate Report</h3>
        <p style="color: #6b7280; margin-bottom: 20px;">${escapeHtml(error.message)}</p>
        <button onclick="document.getElementById('closeReportModal').click()" style="padding: 10px 20px; background: #667eea; color: white; border: none; border-radius: 8px; cursor: pointer;">Close</button>
      </div>
    `;
  }
}

function createWeeklyReportHTML(report) {
  const totalHours = Math.round(report.totalTime / 3600000);
  const totalMinutes = Math.round((report.totalTime % 3600000) / 60000);
  const productiveHours = Math.round(report.productiveTime / 3600000);
  const distractionHours = Math.round(report.distractionTime / 3600000);

  // Check if we have categorized data
  const hasDistractingSites = report.topDistractingSites && report.topDistractingSites.length > 0;
  const hasProductiveSites = report.topProductiveSites && report.topProductiveSites.length > 0;
  const hasAnyCategorizedSites = hasDistractingSites || hasProductiveSites;

  // Top distracting sites HTML
  let topDistractingSitesHTML = '';
  if (hasDistractingSites) {
    report.topDistractingSites.slice(0, 5).forEach(site => {
      const siteMinutes = Math.round(site.totalTime / 60000);
      topDistractingSitesHTML += `
        <div class="site-item">
          <div>
            <div class="site-name">${escapeHtml(site.domain)}</div>
            <div style="font-size: 0.8rem; color: #6b7280;">${escapeHtml(site.category)}</div>
          </div>
          <div class="site-time">${siteMinutes}m</div>
        </div>
      `;
    });
  } else {
    topDistractingSitesHTML = '<p style="color: #9ca3af; text-align: center; padding: 20px;">No distracting sites this week! 🎉</p>';
  }

  // Top productive sites HTML
  let topProductiveSitesHTML = '';
  if (hasProductiveSites) {
    report.topProductiveSites.slice(0, 5).forEach(site => {
      const siteMinutes = Math.round(site.totalTime / 60000);
      topProductiveSitesHTML += `
        <div class="site-item">
          <div>
            <div class="site-name">${escapeHtml(site.domain)}</div>
            <div style="font-size: 0.8rem; color: #6b7280;">${escapeHtml(site.category)}</div>
          </div>
          <div class="site-time">${siteMinutes}m</div>
        </div>
      `;
    });
  } else {
    topProductiveSitesHTML = '<p style="color: #9ca3af; text-align: center; padding: 20px;">No productive sites tracked.</p>';
  }

  // All sites HTML (for when categorization hasn't happened)
  let allSitesHTML = '';
  if (!hasAnyCategorizedSites && report.topAllSites && report.topAllSites.length > 0) {
    report.topAllSites.slice(0, 10).forEach(site => {
      const hours = Math.floor(site.totalTime / 3600000);
      const mins = Math.round((site.totalTime % 3600000) / 60000);
      const timeStr = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
      allSitesHTML += `
        <div class="site-item">
          <div>
            <div class="site-name">${escapeHtml(site.domain)}</div>
            <div style="font-size: 0.8rem; color: #6b7280;">${escapeHtml(site.category)} • ${site.visits} visits</div>
          </div>
          <div class="site-time">${timeStr}</div>
        </div>
      `;
    });
  }

  // Check if this is a fresh install (no data yet)
  const isNewInstall = report.totalTime === 0;

  if (isNewInstall) {
    return `
      <div class="report-card">
        <div style="text-align: center; padding: 60px 20px;">
          <div style="font-size: 64px; margin-bottom: 20px;">👋</div>
          <h3 style="margin-bottom: 12px; color: #374151;">Welcome to Weekly Reports!</h3>
          <p style="color: #6b7280; margin-bottom: 20px; line-height: 1.6;">
            Your weekly report is empty because you just installed the extension.<br>
            Start browsing, and come back in a few hours or days to see your insights!
          </p>
          <div style="background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 12px; padding: 16px; margin-top: 24px;">
            <p style="color: #0369a1; font-size: 14px; margin: 0;">
              💡 <strong>Tip:</strong> Data is auto-saved every 10 seconds while you browse.<br>
              The report analyzes your browsing from the past 7 days.
            </p>
          </div>
        </div>
      </div>
    `;
  }

  // Build distraction insights HTML
  let distractionInsightsHTML = '';
  if (report.totalDistractionSessions > 0) {
    const avgSessionMins = Math.round(report.avgSessionDuration / 60000);
    distractionInsightsHTML = `
      <div style="background: #fef3c7; border: 1px solid #fbbf24; border-radius: 12px; padding: 16px; margin-bottom: 20px;">
        <h4 style="margin: 0 0 12px 0; color: #92400e; font-size: 14px; font-weight: 600;">⚠️ Distraction Patterns Detected</h4>
        <div style="color: #78350f; font-size: 13px; line-height: 1.6;">
          • <strong>${report.totalDistractionSessions} distraction sessions</strong> detected this week<br>
          • Average session duration: <strong>${avgSessionMins} minutes</strong><br>
          ${report.peakDistractionTimes && report.peakDistractionTimes.length > 0 ?
            `• Peak distraction times: ${report.peakDistractionTimes.map(p => {
              const hour12 = p.hour > 12 ? p.hour - 12 : p.hour;
              const ampm = p.hour >= 12 ? 'PM' : 'AM';
              return `<strong>${hour12}:00 ${ampm}</strong>`;
            }).join(', ')}<br>` : ''}
          ${report.behavioralInsights.contextSwitching > 0.7 ?
            '• <strong style="color: #dc2626;">High context switching</strong> detected - try focused work blocks' : ''}
        </div>
      </div>
    `;
  }

  // Build behavioral signals HTML
  let behavioralSignalsHTML = '';
  if (report.behavioralInsights) {
    const signals = report.behavioralInsights;
    behavioralSignalsHTML = `
      <div class="report-section">
        <h3 class="report-section-title">📊 Behavioral Insights</h3>
        <div style="background: #f9fafb; border-radius: 12px; padding: 16px;">
          <div style="margin-bottom: 12px;">
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
              <span style="font-size: 13px; color: #6b7280;">Productive Ratio</span>
              <span style="font-size: 13px; font-weight: 600; color: #374151;">${Math.round(signals.productiveRatio * 100)}%</span>
            </div>
            <div style="background: #e5e7eb; height: 8px; border-radius: 4px; overflow: hidden;">
              <div style="background: linear-gradient(90deg, #10b981, #34d399); height: 100%; width: ${signals.productiveRatio * 100}%;"></div>
            </div>
          </div>
          <div style="margin-bottom: 12px;">
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
              <span style="font-size: 13px; color: #6b7280;">Context Switching</span>
              <span style="font-size: 13px; font-weight: 600; color: #374151;">${Math.round(signals.contextSwitching * 100)}%</span>
            </div>
            <div style="background: #e5e7eb; height: 8px; border-radius: 4px; overflow: hidden;">
              <div style="background: linear-gradient(90deg, #f59e0b, #fb923c); height: 100%; width: ${signals.contextSwitching * 100}%;"></div>
            </div>
          </div>
          <div style="margin-bottom: 12px;">
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
              <span style="font-size: 13px; color: #6b7280;">Distraction Streak</span>
              <span style="font-size: 13px; font-weight: 600; color: #374151;">${Math.round(signals.distractionStreak * 100)}%</span>
            </div>
            <div style="background: #e5e7eb; height: 8px; border-radius: 4px; overflow: hidden;">
              <div style="background: linear-gradient(90deg, #ef4444, #f87171); height: 100%; width: ${signals.distractionStreak * 100}%;"></div>
            </div>
          </div>
          <div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
              <span style="font-size: 13px; color: #6b7280;">Time on Distractions</span>
              <span style="font-size: 13px; font-weight: 600; color: #374151;">${Math.round(signals.durationOnDistraction * 100)}%</span>
            </div>
            <div style="background: #e5e7eb; height: 8px; border-radius: 4px; overflow: hidden;">
              <div style="background: linear-gradient(90deg, #8b5cf6, #a78bfa); height: 100%; width: ${signals.durationOnDistraction * 100}%;"></div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // Build common patterns HTML
  let commonPatternsHTML = '';
  if (report.commonPatterns && report.commonPatterns.length > 0) {
    commonPatternsHTML = `
      <div class="report-section">
        <h3 class="report-section-title">🔄 Common Browsing Patterns</h3>
        <div style="background: #f9fafb; border-radius: 12px; padding: 16px;">
          ${report.commonPatterns.map(p => `
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid #e5e7eb;">
              <span style="font-size: 13px; color: #374151;">${escapeHtml(p.pattern)}</span>
              <span style="font-size: 12px; font-weight: 600; color: #6b7280; background: #e5e7eb; padding: 2px 8px; border-radius: 12px;">${p.count}×</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  // If no categorized sites, show all sites instead
  if (!hasAnyCategorizedSites && allSitesHTML) {
    return `
      <div class="report-card">
        <div style="text-align: center; margin-bottom: 24px; padding: 16px; background: #f9fafb; border-radius: 12px;">
          <div style="font-size: 14px; color: #6b7280; margin-bottom: 4px;">Week: ${escapeHtml(report.weekRange || 'Last 7 days')}</div>
        </div>

        <div class="insights-grid">
          <div class="insight-card">
            <div class="insight-value">${totalHours}h ${totalMinutes}m</div>
            <div class="insight-label">Total Time</div>
          </div>
          <div class="insight-card">
            <div class="insight-value">${report.productivityScore}%</div>
            <div class="insight-label">Productivity</div>
          </div>
          <div class="insight-card">
            <div class="insight-value">${productiveHours}h</div>
            <div class="insight-label">Productive</div>
          </div>
          <div class="insight-card">
            <div class="insight-value">${distractionHours}h</div>
            <div class="insight-label">Distracting</div>
          </div>
        </div>

        <div style="background: #fffbeb; border: 1px solid #fcd34d; border-radius: 12px; padding: 16px; margin-bottom: 20px;">
          <p style="color: #92400e; font-size: 14px; margin: 0;">
            ⏳ <strong>Sites are being categorized...</strong><br>
            AI categorization is still in progress. Your sites will be sorted into Productive/Distracting categories soon.
          </p>
        </div>

        <div class="report-section">
          <h3 class="report-section-title">📊 All Browsing Activity</h3>
          <div class="site-list">
            ${allSitesHTML}
          </div>
        </div>

        ${behavioralSignalsHTML}
        ${commonPatternsHTML}
      </div>
    `;
  }

  return `
    <div class="report-card">
      <div style="text-align: center; margin-bottom: 24px; padding: 16px; background: #f9fafb; border-radius: 12px;">
        <div style="font-size: 14px; color: #6b7280; margin-bottom: 4px;">Week: ${escapeHtml(report.weekRange || 'Last 7 days')}</div>
      </div>

      <div class="insights-grid">
        <div class="insight-card">
          <div class="insight-value">${totalHours}h ${totalMinutes}m</div>
          <div class="insight-label">Total Time</div>
        </div>
        <div class="insight-card">
          <div class="insight-value">${report.productivityScore}%</div>
          <div class="insight-label">Productivity</div>
        </div>
        <div class="insight-card">
          <div class="insight-value">${productiveHours}h</div>
          <div class="insight-label">Productive</div>
        </div>
        <div class="insight-card">
          <div class="insight-value">${distractionHours}h</div>
          <div class="insight-label">Distracting</div>
        </div>
      </div>

      ${distractionInsightsHTML}

      ${behavioralSignalsHTML}

      ${commonPatternsHTML}

      <div class="report-section">
        <h3 class="report-section-title">🎯 Top Productive Sites</h3>
        <div class="site-list">
          ${topProductiveSitesHTML}
        </div>
      </div>

      <div class="report-section">
        <h3 class="report-section-title">⚠️ Top Distracting Sites</h3>
        <div class="site-list">
          ${topDistractingSitesHTML}
        </div>
      </div>
    </div>
  `;
}

function generateAIRecommendations(report) {
  const recommendations = [];

  // Based on productivity score
  if (report.productivityScore < 30) {
    recommendations.push(`Low productivity score (${report.productivityScore}%). Try setting specific goals before browsing.`);
  } else if (report.productivityScore > 70) {
    recommendations.push(`Great productivity score (${report.productivityScore}%)! Keep up the good work! 🎉`);
  }

  // Based on top distracting sites
  if (report.topDistractingSites && report.topDistractingSites.length > 0) {
    const topSite = report.topDistractingSites[0];
    const hours = Math.round(topSite.totalTime / 3600000);
    const mins = Math.round((topSite.totalTime % 3600000) / 60000);
    if (hours > 0 || mins > 30) {
      recommendations.push(`Consider limiting time on ${topSite.domain} - you spent ${hours}h ${mins}m there this week.`);
    }
  }

  // Based on total time
  const totalHours = Math.round(report.totalTime / 3600000);
  if (totalHours > 40) {
    recommendations.push(`High screen time (${totalHours}h). Take regular breaks to prevent eye strain.`);
  }

  // General advice
  if (recommendations.length < 2) {
    recommendations.push(`Use website blockers during focused work sessions.`);
    recommendations.push(`Try the Pomodoro Technique: 25 min work, 5 min break.`);
  }

  return recommendations.slice(0, 4);
}
