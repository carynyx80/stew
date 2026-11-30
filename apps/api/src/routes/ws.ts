import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { sessionFrom, verifyToken } from "../auth.js";

export async function wsRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/ws", { websocket: true }, async (socket, req) => {
    const q = req.query as { token?: string };
    let user = q.token ? await verifyToken(ctx.config, q.token, "ws") : null;
    if (!user) user = await sessionFrom(req, ctx.config);
    ctx.hub.add(socket, user?.id ?? null);
  });
}
