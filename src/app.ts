import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { pinoHttp } from "pino-http";
import { errorHandler } from "./middleware/error.js";
import { mentionsRouter } from "./mentions/router.js";

const PUBLIC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../public",
);

export function createApp(options: { logger?: boolean } = {}): express.Express {
  const app = express();
  if (options.logger !== false) {
    app.use(pinoHttp());
  }
  app.use(express.json({ limit: "5mb" }));
  app.use(express.static(PUBLIC_DIR));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.use(mentionsRouter);

  app.use(errorHandler);
  return app;
}
