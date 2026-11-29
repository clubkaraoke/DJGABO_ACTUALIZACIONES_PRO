import { Readable } from "node:stream";
import { spawn } from "node:child_process";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { assets, collections, karaokes } from "../db/schema.js";
import { openDemoAudioWithRecovery } from "../services/demoAudioRecovery.js";
import { deriveSourceGroup, isClubKaraokeSource } from "../services/sourceGroup.js";
import { signDemoTicket, verifyDemoTicket } from "../auth/demoTicket.js";
import {
  DEMO_BACKGROUND_TYPES,
  DEMO_PLAYER_QUALITIES,
  type DemoPlayerSettings,
} from "../services/DemoPlayerSettingsService.js";

const presetSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  name: z.string().min(1).max(60),
  backgroundType: z.enum(DEMO_BACKGROUND_TYPES),
  backgroundValue: z.string().max(600),
  logoUrl: z.string().max(300).nullable(),
  logoX: z.number().min(0).max(100),
  logoY: z.number().min(0).max(100),
  logoWidth: z.number().min(4).max(45),
  logoOpacity: z.number().min(0.1).max(1),
});

const settingsSchema = z.object({
  enabled: z.boolean(),
  startSeconds: z.number().int().min(0).max(600),
  durationSeconds: z.number().int().min(15).max(90),
  quality: z.enum(DEMO_PLAYER_QUALITIES),
  activePresetId: z.string().min(1).max(64),
  presets: z.array(presetSchema).min(1).max(20),
});

const uploadSchema = z.object({
  kind: z.enum(["background", "logo"]),
  dataUrl: z.string().min(20),
});

function replaceExtension(path: string, extension: string): string {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  const base = dot > slash ? path.slice(0, dot) : path;
  return `${base}.${extension}`;
}

type DemoMedia =
  | {
      ok: true;
      karaoke: typeof karaokes.$inferSelect;
      collection: typeof collections.$inferSelect;
      audioAsset: typeof assets.$inferSelect;
      audioKey: string;
      audioProviderFileId: string | null;
      cdgKey: string;
      cdgProviderFileId: string | null;
      settings: DemoPlayerSettings;
    }
  | { ok: false; status: number; error: string; message: string };

async function resolveDemoMedia(
  fastify: FastifyInstance,
  userId: string | null,
  karaokeId: string,
  options: { requireCdg?: boolean } = {},
): Promise<DemoMedia> {
  const settings = await fastify.demoPlayerSettingsService.get();
  if (!settings.enabled) {
    return { ok: false, status: 403, error: "DEMO_DISABLED", message: "Los demos están desactivados." };
  }

  const karaoke = await fastify.db.query.karaokes.findFirst({ where: (k, { eq, and }) => and(eq(k.id, karaokeId),eq(k.catalogActive,true)) });
  if (!karaoke) {
    return { ok: false, status: 404, error: "KARAOKE_NOT_FOUND", message: "Karaoke no encontrado." };
  }

  if (userId) {
    const access = await fastify.authorizationService.canAccessCollection(userId, karaoke.collectionId);
    if (!access.allowed) {
      return { ok: false, status: 403, error: access.reason ?? "FORBIDDEN", message: "No tienes acceso a esta colección." };
    }
  }

  const collection = await fastify.db.query.collections.findFirst({ where: (c, { eq }) => eq(c.id, karaoke.collectionId) });
  if (!collection || !collection.active || !karaoke.masterAssetId) {
    return { ok: false, status: 404, error: "ASSET_NOT_AVAILABLE", message: "El karaoke no tiene audio disponible." };
  }

  const audioAsset = await fastify.db.query.assets.findFirst({ where: (a, { eq }) => eq(a.id, karaoke.masterAssetId!) });
  if (!audioAsset) {
    return { ok: false, status: 404, error: "ASSET_NOT_AVAILABLE", message: "El karaoke no tiene audio disponible." };
  }

  let audioKey = audioAsset.storageKey;
  let audioProviderFileId = audioAsset.providerFileId ?? null;
  if (audioProviderFileId) {
    try {
      audioKey = await fastify.storageService.getCurrentPathForProviderFileId(audioProviderFileId);
    } catch {
      // El storageKey indexado sigue siendo un fallback válido.
    }
  } else {
    try {
      const metadata = await fastify.storageService.getMetadata(audioKey);
      audioProviderFileId = metadata.providerFileId ?? null;
    } catch {
      // Fallback por storageKey.
    }
  }

  const group = deriveSourceGroup(audioKey, collection.storagePath);
  if (!isClubKaraokeSource(group)) {
    return {
      ok: false,
      status: 403,
      error: "DEMO_NOT_ALLOWED_FOR_SOURCE",
      message: "El demo solo está disponible para Club Karaoke.",
    };
  }

  let cdgKey = replaceExtension(audioKey, "cdg");
  let cdgProviderFileId: string | null = null;

  if (options.requireCdg !== false) {
    let metadata = null;
    try {
      metadata = await fastify.storageService.getMetadata(cdgKey);
    } catch {
      const upper = replaceExtension(audioKey, "CDG");
      try {
        metadata = await fastify.storageService.getMetadata(upper);
        cdgKey = upper;
      } catch {
        metadata = null;
      }
    }

    if (!metadata) {
      return {
        ok: false,
        status: 404,
        error: "CDG_NOT_AVAILABLE",
        message: "No se encontró el archivo CDG asociado a este karaoke.",
      };
    }

    cdgProviderFileId = metadata.providerFileId ?? null;
  }

  return {
    ok: true,
    karaoke,
    collection,
    audioAsset,
    audioKey,
    audioProviderFileId,
    cdgKey,
    cdgProviderFileId,
    settings,
  };
}

// Media delivery is optional so removing GABO_MEDIA_ORIGIN restores the legacy flow.
const mediaOrigin = process.env.GABO_MEDIA_ORIGIN?.trim().replace(/\/$/, "");
const mediaBridge = process.env.GABO_MEDIA_BRIDGE_SECRET?.trim();
const cloudMediaEnabled = Boolean(mediaOrigin && mediaBridge);

function effectiveDemoSettings(settings: DemoPlayerSettings): DemoPlayerSettings {
  return cloudMediaEnabled ? { ...settings, startSeconds: 0 } : settings;
}

async function prepareCloudDemo(resolved: Extract<DemoMedia, { ok: true }>) {
  const origin = mediaOrigin!;
  const deadline = Date.now() + 25000;
  const body = JSON.stringify({
    audio: resolved.audioProviderFileId || resolved.audioKey,
    cdg: resolved.cdgProviderFileId || resolved.cdgKey,
    durationSeconds: resolved.settings.durationSeconds,
  });
  while (Date.now() < deadline) {
    const response = await fetch(origin + "/internal/prepare", {
      method: "POST",
      headers: { Authorization: "Bearer " + mediaBridge, "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
    });
    if (response.status === 202) {
      await new Promise(resolve => setTimeout(resolve, 750));
      continue;
    }
    if (!response.ok) throw new Error("MEDIA_HTTP_" + response.status);
    const media = await response.json() as { audioPath?: string; cdgPath?: string; durationSeconds?: number };
    if (typeof media.audioPath !== "string" || typeof media.cdgPath !== "string" ||
        !/^\/media\/[a-f0-9]{64}\/audio\?/.test(media.audioPath) ||
        !/^\/media\/[a-f0-9]{64}\/cdg\?/.test(media.cdgPath) ||
        typeof media.durationSeconds !== "number" || !Number.isFinite(media.durationSeconds) ||
        media.durationSeconds <= 0 || media.durationSeconds > resolved.settings.durationSeconds) {
      throw new Error("MEDIA_INVALID_RESPONSE");
    }
    return { audioUrl: origin + media.audioPath, cdgUrl: origin + media.cdgPath, durationSeconds: media.durationSeconds };
  }
  throw new Error("MEDIA_PREPARE_TIMEOUT");
}

export async function registerDemoPlayerRoutes(fastify: FastifyInstance) {
  fastify.get(
    "/api/demo-player/settings",
    async (_request, reply) => reply.send(effectiveDemoSettings(await fastify.demoPlayerSettingsService.get())),
  );

  fastify.get<{ Params: { fileName: string } }>(
    "/api/demo-player/assets/:fileName",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const asset = await fastify.demoPlayerSettingsService.readImage(request.params.fileName);
      if (!asset) {
        return reply.code(404).send({ error: "ASSET_NOT_FOUND", message: "Imagen no encontrada.", statusCode: 404 });
      }
      reply.header("Content-Type", asset.contentType);
      reply.header("Cache-Control", "public, max-age=31536000, immutable");
      reply.header("X-Content-Type-Options", "nosniff");
      return reply.send(asset.data);
    },
  );

  fastify.get<{ Params: { id: string } }>(
    "/api/preview/cdg/:id/config",
    async (request, reply) => {
      const resolved = await resolveDemoMedia(fastify, null, request.params.id);
      if (!resolved.ok) return reply.code(resolved.status).send(resolved);

      const activePreset =
        resolved.settings.presets.find((preset) => preset.id === resolved.settings.activePresetId) ??
        resolved.settings.presets[0]!;

      if (cloudMediaEnabled) {
        try {
          const media = await prepareCloudDemo(resolved);
          return reply.header("Cache-Control", "no-store").send({
            karaokeId: resolved.karaoke.id,
            title: resolved.karaoke.title,
            artist: resolved.karaoke.artist,
            startSeconds: 0,
            sourceStartSeconds: 0,
            durationSeconds: media.durationSeconds,
            quality: resolved.settings.quality,
            visualPreset: activePreset,
            audioUrl: media.audioUrl,
            cdgUrl: media.cdgUrl,
          });
        } catch (error) {
          request.log.warn({ reason: error instanceof Error ? error.message : "MEDIA_ERROR" }, "Cloudflare demo unavailable");
          return reply.code(503).send({ error: "DEMO_TEMPORARILY_UNAVAILABLE", message: "No se pudo preparar el demo. Intenta nuevamente.", statusCode: 503 });
        }
      }

      const ticket = signDemoTicket(fastify.env, {
        sub: "PUBLIC_DEMO",
        resourceId: resolved.karaoke.id,
      });
      const encoded = encodeURIComponent(ticket);

      return reply.send({
        karaokeId: resolved.karaoke.id,
        title: resolved.karaoke.title,
        artist: resolved.karaoke.artist,
        startSeconds: 0,
        sourceStartSeconds: resolved.settings.startSeconds,
        durationSeconds: resolved.settings.durationSeconds,
        quality: resolved.settings.quality,
        visualPreset: activePreset,
        audioUrl: `/api/preview/cdg/${resolved.karaoke.id}/audio?ticket=${encoded}`,
        cdgUrl: `/api/preview/cdg/${resolved.karaoke.id}/cdg?ticket=${encoded}`,
      });
    },
  );

  fastify.get<{ Params: { id: string }; Querystring: { ticket?: string } }>(
    "/api/preview/cdg/:id/cdg",
    { config: { rateLimit: { max: 40, timeWindow: "1 minute" } } },
    async (request, reply) => {
      let ticket;
      try {
        ticket = verifyDemoTicket(fastify.env, request.query.ticket ?? "");
      } catch {
        return reply.code(401).send({ error: "DEMO_TICKET_INVALID", message: "El demo venció. Ábrelo nuevamente.", statusCode: 401 });
      }
      if (ticket.resourceId !== request.params.id) {
        return reply.code(401).send({ error: "DEMO_TICKET_INVALID", message: "El demo no corresponde a este karaoke.", statusCode: 401 });
      }

      const resolved = await resolveDemoMedia(
        fastify,
        ticket.sub === "PUBLIC_DEMO" ? null : ticket.sub,
        request.params.id,
      );
      if (!resolved.ok) return reply.code(resolved.status).send(resolved);

      const stream = resolved.cdgProviderFileId
        ? await fastify.storageService.getSecureFileByProviderFileIdStream(resolved.cdgProviderFileId)
        : await fastify.storageService.getSecureFileStream(resolved.cdgKey);
      reply.header("Content-Type", "application/octet-stream");
      reply.header("Cache-Control", "private, max-age=300");
      reply.header("X-Content-Type-Options", "nosniff");
      if (stream.contentLength !== null) reply.header("Content-Length", String(stream.contentLength));
      return reply.send(Readable.fromWeb(stream.body as never));
    },
  );

  fastify.get<{ Params: { id: string }; Querystring: { ticket?: string } }>(
    "/api/preview/cdg/:id/audio",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      let ticket;
      try {
        ticket = verifyDemoTicket(fastify.env, request.query.ticket ?? "");
      } catch {
        return reply.code(401).send({ error: "DEMO_TICKET_INVALID", message: "El demo venció. Ábrelo nuevamente.", statusCode: 401 });
      }
      if (ticket.resourceId !== request.params.id) {
        return reply.code(401).send({ error: "DEMO_TICKET_INVALID", message: "El demo no corresponde a este karaoke.", statusCode: 401 });
      }

      const resolved = await resolveDemoMedia(
        fastify,
        ticket.sub === "PUBLIC_DEMO" ? null : ticket.sub,
        request.params.id,
        { requireCdg: false },
      );
      if (!resolved.ok) return reply.code(resolved.status).send(resolved);

      const source = await openDemoAudioWithRecovery(fastify.storageService, resolved.audioAsset, {
        expectedSource: (key) => isClubKaraokeSource(deriveSourceGroup(key, resolved.collection.storagePath)),
        onRepaired: async (metadata) => {
          try {
            // Only update this asset; never alter karaoke-CDG pairing.
            await fastify.db.update(assets).set({
              providerFileId: metadata.providerFileId ?? null,
              size: metadata.size,
            }).where(and(
              eq(assets.id, resolved.audioAsset.id),
              resolved.audioAsset.providerFileId
                ? eq(assets.providerFileId, resolved.audioAsset.providerFileId)
                : isNull(assets.providerFileId),
            ));
            request.log.info({ assetId: resolved.audioAsset.id }, "Repaired stale Dropbox WAV identifier");
          } catch (err) {
            request.log.warn({ err, assetId: resolved.audioAsset.id }, "Could not persist recovered WAV identifier");
          }
        },
      });
      const input = Readable.fromWeb(source.body as never);
      const ffmpeg = spawn(
        "ffmpeg",
        [
          "-hide_banner",
          "-loglevel", "error",
          "-i", "pipe:0",
          "-ss", String(resolved.settings.startSeconds),
          "-t", String(resolved.settings.durationSeconds),
          "-vn",
          "-map_metadata", "-1",
          "-ac", "2",
          "-ar", "44100",
          "-c:a", "libmp3lame",
          "-b:a", "160k",
          "-f", "mp3",
          "pipe:1",
        ],
        { stdio: ["pipe", "pipe", "pipe"] },
      );

      let stderr = "";
      const chunks: Buffer[] = [];
      ffmpeg.stderr.on("data", (chunk) => {
        if (stderr.length < 4000) stderr += String(chunk);
      });
      ffmpeg.stdout.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));

      input.on("error", () => ffmpeg.stdin.destroy());
      ffmpeg.stdin.on("error", () => input.destroy());
      input.pipe(ffmpeg.stdin);

      const output = await new Promise<Buffer>((resolve, reject) => {
        ffmpeg.once("error", reject);
        ffmpeg.once("close", (code) => {
          input.destroy();
          if (code === 0) {
            resolve(Buffer.concat(chunks));
            return;
          }
          request.log.warn({ code, stderr: stderr.slice(-1000) }, "ffmpeg demo preview failed");
          reject(new Error("DEMO_TRANSCODE_FAILED"));
        });
      });

      reply.header("Content-Type", "audio/mpeg");
      reply.header("Content-Length", String(output.length));
      reply.header("Cache-Control", "private, no-store");
      reply.header("Accept-Ranges", "none");
      reply.header("X-Content-Type-Options", "nosniff");
      return reply.send(output);
    },
  );

  const adminGuard = { preHandler: [fastify.authenticate, fastify.requireRole("ADMIN")] };

  fastify.get("/api/admin/demo-player-settings", adminGuard, async (_request, reply) => {
    return reply.send(effectiveDemoSettings(await fastify.demoPlayerSettingsService.get()));
  });

  fastify.put(
    "/api/admin/demo-player-settings",
    {
      ...adminGuard,
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
      bodyLimit: 512 * 1024,
    },
    async (request, reply) => {
      const parsed = settingsSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "INVALID_INPUT",
          message: "Configuración del demo inválida.",
          statusCode: 400,
        });
      }
      return reply.send(await fastify.demoPlayerSettingsService.update(effectiveDemoSettings(parsed.data)));
    },
  );

  fastify.post(
    "/api/admin/demo-player-assets",
    {
      ...adminGuard,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      bodyLimit: 9 * 1024 * 1024,
    },
    async (request, reply) => {
      const parsed = uploadSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "INVALID_IMAGE", message: "Imagen inválida.", statusCode: 400 });
      }
      try {
        const url = await fastify.demoPlayerSettingsService.saveImage(parsed.data.kind, parsed.data.dataUrl);
        return reply.send({ url });
      } catch (error) {
        const message = error instanceof Error ? error.message : "INVALID_IMAGE";
        const tooLarge = message === "IMAGE_TOO_LARGE";
        return reply.code(tooLarge ? 413 : 400).send({
          error: message,
          message: tooLarge ? "La imagen supera 6 MB." : "Usa PNG, JPG o WEBP.",
          statusCode: tooLarge ? 413 : 400,
        });
      }
    },
  );

  fastify.get("/api/admin/demo-player-settings/sample", adminGuard, async (_request, reply) => {
    const candidates = await fastify.db.query.karaokes.findMany({
      orderBy: (k, { desc }) => desc(k.createdAt),
      limit: 1000,
      with: { masterAsset: true, collection: true },
    });

    for (const candidate of candidates) {
      if (!candidate.masterAsset || !candidate.collection) continue;

      let currentPath = candidate.masterAsset.storageKey;
      if (candidate.masterAsset.providerFileId) {
        try {
          currentPath = await fastify.storageService.getCurrentPathForProviderFileId(candidate.masterAsset.providerFileId);
        } catch {
          // Continúa con storageKey.
        }
      }

      const group = deriveSourceGroup(currentPath, candidate.collection.storagePath);
      if (!isClubKaraokeSource(group)) continue;

      const cdgLower = replaceExtension(currentPath, "cdg");
      const cdgUpper = replaceExtension(currentPath, "CDG");
      if (!(await fastify.storageService.exists(cdgLower)) && !(await fastify.storageService.exists(cdgUpper))) {
        continue;
      }

      return reply.send({
        karaokeId: candidate.id,
        title: candidate.title,
        artist: candidate.artist,
      });
    }

    return reply.code(404).send({
      error: "SAMPLE_NOT_FOUND",
      message: "No se encontró un karaoke de Club Karaoke con CDG disponible.",
      statusCode: 404,
    });
  });
}
