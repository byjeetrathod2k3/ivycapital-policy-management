# Ivy Capital IBOS — New System Direct Setup Guide

This package contains the clean **Ivy Capital IBOS** application source code, `.env.example`, and automated setup scripts ready for fresh deployment on a new machine.

## Prerequisites on the New System
1. **Node.js 20+** (`https://nodejs.org/`)
2. **pnpm** (`npm install -g pnpm` or `corepack enable`)
3. **PostgreSQL 14–17** running locally on `127.0.0.1:5432` (user `postgres`) **OR** **Docker Desktop** (uses `docker-compose.yml`)

## One-Step Setup & Run

### Windows (PowerShell)
Open PowerShell in the extracted folder and run:
```powershell
powershell -ExecutionPolicy Bypass -File .\setup-and-run.ps1
```

### Linux / macOS
```bash
chmod +x setup-and-run.sh
./setup-and-run.sh
```

The setup script will automatically:
1. Create `.env` from `.env.example` with fresh cryptographic secrets.
2. Install workspace dependencies (`pnpm install`).
3. Generate the Prisma client (`pnpm db:generate`).
4. Apply Prisma migrations (`pnpm db:migrate:deploy`) and seed base roles, insurers, categories, and the Super Admin account (`pnpm db:seed`).
5. Build all packages (`pnpm build`).
6. Launch the **API** (`http://localhost:4000`), **Worker**, and **Web App** (`http://localhost:3000`).

## Default Admin Credentials
- **URL:** `http://localhost:3000`
- **Email:** `admin@ivycapital.local`
- **Password:** `Ivy#92a682dda64fe1fa`
