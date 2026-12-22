import { Router, Request, Response } from 'express';
import { requireAdmin } from '../middleware/auth.middleware';
import {
  getHttpCorsConfig,
  getSocketCorsConfig,
  parseOriginList,
  CorsOriginConfig,
} from '../utils/cors';

const router = Router();

/**
 * @openapi
 * /api/admin/cors-diagnostics:
 *   get:
 *     summary: Resolved CORS origin allowlist for HTTP and Socket.IO
 *     description: |
 *       Returns the effective CORS configuration that this process is
 *       enforcing right now, so operators can debug origin-mismatch
 *       errors against frontends without needing shell access.
 *       Admin only. Exposes only the resolved allowlist plus the
 *       config-shaping env vars (`NODE_ENV`, `CLIENT_URL`,
 *       `ALLOWED_ORIGINS`). No secrets are returned, and an optional
 *       `?origin=` query parameter reports whether that origin would
 *       be accepted.
 *
 *       The `http` block reflects the Express CORS middleware (methods,
 *       allowed headers, credentials). The `socket` block reflects the
 *       Socket.IO server CORS config (methods, credentials).
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: origin
 *         schema:
 *           type: string
 *         description: An origin to test against the resolved allowlist.
 *     responses:
 *       200:
 *         description: Resolved CORS configuration
 */
router.get('/', requireAdmin, (req: Request, res: Response) => {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const clientUrl = process.env.CLIENT_URL ?? null;
  const allowedOrigins = parseOriginList(process.env.ALLOWED_ORIGINS);

  const normalize = (
    resolved: CorsOriginConfig,
  ): { allowAll: boolean; origins: string[] } => {
    if (resolved === true || resolved === '*') {
      return { allowAll: true, origins: [] };
    }
    if (Array.isArray(resolved)) {
      return { allowAll: false, origins: resolved };
    }
    if (typeof resolved === 'string') {
      return { allowAll: false, origins: [resolved] };
    }
    return { allowAll: false, origins: [] };
  };

  let http: {
    allowAll: boolean;
    origins: string[];
    methods: string[];
    allowedHeaders: string[];
    credentials: boolean;
    error?: string;
  };
  let socket: {
    allowAll: boolean;
    origins: string[];
    methods: string[];
    credentials: boolean;
    error?: string;
  };

  try {
    const httpConfig = getHttpCorsConfig();
    const httpNormalized = normalize(httpConfig.origin);
    http = {
      ...httpNormalized,
      methods: httpConfig.methods,
      allowedHeaders: httpConfig.allowedHeaders,
      credentials: httpConfig.credentials,
    };
  } catch (e) {
    http = {
      allowAll: false,
      origins: [],
      methods: [],
      allowedHeaders: [],
      credentials: false,
      error: (e as Error).message,
    };
  }

  try {
    const socketConfig = getSocketCorsConfig();
    const socketNormalized = normalize(socketConfig.origin);
    socket = {
      ...socketNormalized,
      methods: socketConfig.methods,
      credentials: socketConfig.credentials,
    };
  } catch (e) {
    socket = {
      allowAll: false,
      origins: [],
      methods: [],
      credentials: false,
      error: (e as Error).message,
    };
  }

  const testOrigin =
    typeof req.query.origin === 'string' ? req.query.origin : null;

  const matches = (origins: string[], allowAll: boolean): boolean | null => {
    if (testOrigin === null) return null;
    if (allowAll) return true;
    return origins.includes(testOrigin);
  };

  res.json({
    env: {
      nodeEnv,
      clientUrl,
      allowedOrigins,
    },
    http,
    socket,
    test: testOrigin
      ? {
          origin: testOrigin,
          httpAllowed: matches(http.origins, http.allowAll),
          socketAllowed: matches(socket.origins, socket.allowAll),
        }
      : null,
  });
});

export default router;
