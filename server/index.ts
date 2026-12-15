import dotenv from 'dotenv';
// Load environment variables based on NODE_ENV
const envFile = process.env.NODE_ENV === 'production' ? '.env.production' : '.env.development';
if (process.env.E2E_PRODUCTION_BUILD !== '1') {
  console.log(`Loading environment from: ${envFile}`);
  dotenv.config({ path: envFile });
}

import express, { type Request, type Response, type NextFunction } from "express";
import { setupVite, serveStatic, log } from "./vite";
import { formatDevApiResponseLogSuffix } from "../shared/log-sanitize.js";
import { createServer } from "http";
import { createListenOptions } from "./listen-options";
// Use the same API logic as production
import { expressMiddleware } from "../api/index.js";

const app = express();
app.post('/api/shopping/:familyId/receipt-scan', express.json({ limit: '4mb', inflate: false }));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: unknown;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    if (app.get("env") === "development" && !path.includes('/receipt-scan')) capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      logLine += formatDevApiResponseLogSuffix(
        res.statusCode,
        duration,
        capturedJsonResponse,
      );

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

// Use the same API handler as production
app.use('/api', expressMiddleware);

(async () => {
  const server = createServer(app);

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const code = err && typeof err === "object" && "status" in err ? err.status : undefined;
    const status = typeof code === "number" && code >= 400 && code < 600 ? code : 500;
    // Body parser diagnostics can include raw JSON and secrets.
    res.status(status).json({ message: status >= 500 ? "Internal server error" : "Invalid request" });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // ALWAYS serve the app on port 5000
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = process.env.PORT || 5000;
  server.listen(createListenOptions(port), () => {
    log(`serving on port ${port}`);
  });
})();
