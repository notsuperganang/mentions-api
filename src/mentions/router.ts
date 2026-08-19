import { Router } from "express";
import type { ZodError } from "zod";
import { HttpError } from "../middleware/error.js";
import { searchMentions, statsByDay, statsBySource } from "./repository.js";
import { ingestMentions } from "./service.js";
import {
  bulkIngestSchema,
  searchQuerySchema,
  statsQuerySchema,
} from "./validation.js";

function badRequest(error: ZodError): HttpError {
  const issue = error.issues[0];
  const detail = issue
    ? `${issue.path.join(".") || "query"}: ${issue.message}`
    : "invalid request";
  return new HttpError(400, detail);
}

export const mentionsRouter = Router();

mentionsRouter.post("/internal/mentions/bulk", async (req, res) => {
  const body = bulkIngestSchema.safeParse(req.body);
  if (!body.success) {
    throw new HttpError(400, "Request body must be a JSON array of mentions");
  }
  res.json(await ingestMentions(body.data));
});

mentionsRouter.get("/mentions", async (req, res) => {
  const query = searchQuerySchema.safeParse(req.query);
  if (!query.success) throw badRequest(query.error);
  const { rows, total } = await searchMentions(query.data);
  res.json({
    data: rows,
    meta: {
      total,
      limit: query.data.limit,
      offset: query.data.offset,
    },
  });
});

mentionsRouter.get("/mentions/stats", async (req, res) => {
  const query = statsQuerySchema.safeParse(req.query);
  if (!query.success) {
    throw new HttpError(400, "group_by must be 'source' or 'day'");
  }
  if (query.data.group_by === "source") {
    res.json({ group_by: "source", data: await statsBySource() });
  } else {
    const { days, unknownDates } = await statsByDay();
    res.json({ group_by: "day", data: days, unknownDates });
  }
});
