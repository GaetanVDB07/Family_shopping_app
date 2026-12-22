# Database Setup Quick Reference

Follow the [deployment guide](DEPLOYMENT.md) for a new project or an upgrade.
The versioned migrations include public and private tables, grants, row
policies, Realtime publication and private presence channels.

## 🎯 Goal
Set up separate development and production databases so you can:
- Safely test changes without affecting live users
- Have clean data separation
- Deploy with confidence

## Environment files
- `.env.development` holds local Supabase settings only. `npm run dev` reads it.
- `.env.production` holds the live settings. Never copy it over `.env.development`.

## 🚀 Quick Setup Steps

1. Start Docker, then run `npx supabase@latest start`.
2. Copy `.env.example` to `.env.development`.
3. Fill it with the values from `npx supabase@latest status -o env`.
   `DATABASE_URL` must point at `127.0.0.1`.

### Initialize Database Schemas
```bash
# Setup development database
node --env-file=.env.development scripts/migrate.mjs

# Preview a production migration only after selecting the intended target
node --env-file=.env.production scripts/migrate.mjs --dry-run
```

### Test development
```bash
npm run dev
```

## 🔄 Daily Workflow After Setup

### Development Work
```bash
npm run dev
# Make changes, test with dev database
```

### Deploy to Production
```bash
git add .
git commit -m "Your changes"
git push origin main
# Your deployment platform will use .env.production automatically
```

## 🆘 If Something Goes Wrong
- Each database is independent - one can't break the other

## 📞 Need Help?
Run: `./setup-databases.sh` for the interactive guide
