# 🩸 Pulse Connect

**Pulse Connect** is an AI-powered emergency blood coordination platform that connects **patients, hospitals, blood centres, and verified donors** through smart matching, multilingual AI assistance, and location-based search across India.

Built with **React + TypeScript + Vite**.

## ✨ Features

- 🤖 **Smart matching** — connects requests with the right donors, blood banks, and hospitals
- 🌐 **Multilingual AI** — assistance in multiple Indian languages
- 📍 **Location-based search** — state → district → tehsil cascading location picker with an official India location directory
- 🏥 **Multi-role ecosystem** — patients, hospitals, blood centres, and donors on one platform
- ⚡ **Instant alerts** — emergency requests reach nearby verified donors fast

## 🛠️ Tech Stack

| Layer     | Technology                     |
| --------- | ------------------------------ |
| Frontend  | React 19, TypeScript           |
| Build     | Vite                           |
| Linting   | Oxlint                         |
| Icons     | Lucide React                   |
| Locations | India location directory (API) |

## 🚀 Getting Started

### Prerequisites

- Node.js ≥ 18
- npm

### Installation

```bash
git clone https://github.com/deva2006-raut/PULSE-CONNECT.git
cd PULSE-CONNECT
npm install
```

### Configuration

Copy the example env file and fill in your values:

```bash
cp .env.example .env
```

| Variable               | Description                                                        |
| ---------------------- | ------------------------------------------------------------------ |
| `VITE_LOCATION_API_URL` | Endpoint returning `string[]` for a state/district/tehsil query |

### Run in development

```bash
npm run dev
```

### Build for production

```bash
npm run build
npm run preview
```

### Lint

```bash
npm run lint
```

## 📁 Project Structure

```
src/
├── App.tsx             # Main application
├── main.tsx            # Entry point
├── indiaLocations.ts   # India location data
├── locationSearch.ts   # Location search logic
├── languages.ts        # Multilingual support
public/                 # Static assets (icons, favicon)
dist/                   # Production build output
```

## 🤝 Contributing

Contributions are welcome! Feel free to open an issue or submit a pull request.

## 🔗 Connect

- [LinkedIn — Devanshu Raut](https://www.linkedin.com/in/devanshu-raut-632167334/)

## 📄 License

MIT © 2026 Devanshu Raut
