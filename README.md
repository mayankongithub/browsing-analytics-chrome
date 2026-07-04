# AI Browsing Analytics - Chrome Extension

🚀 **AI-powered browsing analytics that tracks your productivity and website usage**

[![Chrome Web Store](https://img.shields.io/badge/Chrome-Web%20Store-blue)](https://chrome.google.com/webstore)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-green)](https://developer.chrome.com/docs/extensions/mv3/)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## Overview

AI Browsing Analytics is a Chrome extension that helps you understand and improve your productivity by tracking your web browsing activity. It uses AI to categorize websites and provides weekly insights into your browsing patterns.

## Features

- ✅ **Real-time Tracking**: Auto-saves your browsing activity every 10 seconds
- ✅ **AI Categorization**: Classifies websites as Educational, Entertainment, Social Media, etc.
- ✅ **Weekly Reports**: Detailed productivity reports (available Saturday 11 PM - Sunday 11 PM IST)
- ✅ **Distraction Detection**: Identifies browsing patterns and potential distractions
- ✅ **Beautiful Dashboard**: Interactive charts and analytics
- ✅ **Dark Mode**: Full dark/light theme support
- ✅ **Privacy-First**: All data stored locally on your device
- ✅ **Multiple AI Providers**: Support for OpenAI, Anthropic, Google Gemini, and OpenRouter

## Installation

### From Chrome Web Store (Recommended)
1. Visit the [Chrome Web Store](https://chrome.google.com/webstore) (link pending)
2. Click "Add to Chrome"
3. Follow the onboarding setup

### From Source
1. Download or clone this repository
2. Open Chrome and go to `chrome://extensions/`
3. Enable "Developer mode" (top-right toggle)
4. Click "Load unpacked"
5. Select the extension folder
6. Complete the onboarding to set up your AI API key

## Setup

1. **Get an AI API Key** (choose one):
   - [OpenAI](https://platform.openai.com/api-keys) - GPT models
   - [Anthropic](https://console.anthropic.com/) - Claude models
   - [Google AI Studio](https://makersuite.google.com/app/apikey) - Gemini models
   - [OpenRouter](https://openrouter.ai/) - Multiple models

2. **Install the Extension** (see Installation above)

3. **Enter Your API Key** during onboarding

4. **Start Browsing** - The extension will automatically track and categorize your activity

## Usage

### Dashboard
Click the extension icon to open the full dashboard with:
- Total browsing time
- Productivity score
- Category breakdown (pie chart)
- Top websites (bar chart)
- Daily trends (line chart)

### Weekly Report
Available every Saturday 11 PM to Sunday 11 PM (IST):
- Click "📊 Report" button in the dashboard
- View detailed weekly analysis
- See distraction patterns and behavioral insights
- Get AI-powered recommendations

### Settings
- Change theme (dark/light mode)
- Update AI provider and API key
- Clear browsing data
- Adjust preferences

## Privacy

**Your privacy is our priority:**
- 🔒 All browsing data is stored **locally** on your device
- 🚫 We **never** send data to our servers
- 🤖 AI categorization only sends URLs/titles to your chosen AI provider (optional)
- 🗑️ Data older than 7 days is automatically deleted
- 📖 Read our full [Privacy Policy](PRIVACY.md)

## Permissions

This extension requires the following permissions:

- **tabs**: Monitor active tab changes to track browsing time
- **storage**: Save browsing history and preferences locally
- **unlimitedStorage**: Store extended browsing history (up to 7 days)
- **idle**: Detect when you're away to pause tracking
- **alarms**: Schedule weekly report checks and auto-save intervals
- **host_permissions** (`<all_urls>`): Track activity across all websites you visit

[Learn more about our permissions usage](PRIVACY.md#how-we-use-your-data)

## Technology Stack

- **Manifest Version**: V3 (Chrome)
- **Frontend**: Vanilla JavaScript, HTML5, CSS3
- **Charts**: Chart.js
- **Storage**: Chrome Storage API
- **AI Integration**: OpenAI, Anthropic, Google, OpenRouter APIs

## Screenshots

*Screenshots coming soon*

## Browser Support

- ✅ Google Chrome (Manifest V3)
- ✅ Microsoft Edge (Manifest V3)
- ✅ Brave Browser (Manifest V3)
- ⚠️ Firefox - Use the [Firefox version](https://github.com/yourusername/browsing-analytics-firefox) (Manifest V2)

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## Support

- 🐛 [Report a Bug](https://github.com/yourusername/browsing-analytics-chrome/issues)
- 💡 [Request a Feature](https://github.com/yourusername/browsing-analytics-chrome/issues)
- 📖 [Documentation](https://github.com/yourusername/browsing-analytics-chrome/wiki)

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Version

**Current Version**: 1.0.1 (Manifest V3)

## Changelog

### v1.0.1 (2026-07-04)
- 🎉 Initial Chrome Web Store release
- ✅ Manifest V3 support
- ✅ AI categorization with multiple providers
- ✅ Weekly distraction reports
- ✅ Dark mode support
- ✅ Real-time tracking with auto-save

---

**Made with ❤️ for productivity enthusiasts**
