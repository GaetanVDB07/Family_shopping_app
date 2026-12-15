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
// @ts-ignore - API handler is in JavaScript
import { expressMiddleware } from "../api/index.js";

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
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

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    if (!res.headersSent) {
      res.status(status).json({ message });
    }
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
