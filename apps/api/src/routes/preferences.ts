import {
  updateUserPreferencesInputSchema,
  userPreferencesResponseSchema,
} from "@musound/shared";
import { Router } from "express";
import { db } from "../db/index.js";
import { requireAuth } from "../middleware/auth.js";
import { getUserPreferences, updateUserPreferences } from "../services/preferences.js";

export interface PreferencesRouterOptions {
  onUserActivity?: (userId: string) => void;
}

export function createPreferencesRouter(options: PreferencesRouterOptions = {}): Router {
  const router = Router();

  router.get("/", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({
        error: "Cơ sở dữ liệu chưa được cấu hình",
        code: "DB_UNAVAILABLE",
      });
      return;
    }

    const preferences = await getUserPreferences(req.user!.id);
    res.status(200).json(userPreferencesResponseSchema.parse({ preferences }));
  });

  router.patch("/", requireAuth, async (req, res) => {
    if (!db) {
      res.status(503).json({
        error: "Cơ sở dữ liệu chưa được cấu hình",
        code: "DB_UNAVAILABLE",
      });
      return;
    }

    const parsed = updateUserPreferencesInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const flattened = parsed.error.flatten();
      const firstErr =
        Object.values(flattened.fieldErrors).flat().find(Boolean) ??
        flattened.formErrors.find(Boolean) ??
        "Dữ liệu tùy chọn không hợp lệ";
      res.status(400).json({
        error: firstErr,
        code: "VALIDATION_ERROR",
        fieldErrors: flattened.fieldErrors,
      });
      return;
    }

    const preferences = await updateUserPreferences(req.user!.id, parsed.data);
    options.onUserActivity?.(req.user!.id);
    res.status(200).json(userPreferencesResponseSchema.parse({ preferences }));
  });

  return router;
}
