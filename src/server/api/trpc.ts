/**
 * YOU PROBABLY DON'T NEED TO EDIT THIS FILE, UNLESS:
 * 1. You want to modify request context (see Part 1).
 * 2. You want to create a new middleware or type of procedure (see Part 3).
 *
 * TL;DR - This is where all the tRPC server stuff is created and plugged in. The pieces you will
 * need to use are documented accordingly near the end.
 */
import { initTRPC, TRPCError } from "@trpc/server"
import superjson from "superjson"
import { ZodError } from "zod"

import { prisma } from "@/server/db"
import { createClient } from "@/lib/supabase/server"
import { AuthenticationError } from "@/use-cases/errors"
import { cookies } from "next/headers"
import { verifyJwt } from "@/lib/jwt"
import { rateLimiter } from "@/lib/rate-limiter"

/**
 * 1. CONTEXT
 *
 * This section defines the "contexts" that are available in the backend API.
 *
 * These allow you to access things when processing a request, like the database, the session, etc.
 *
 * This helper generates the "internals" for a tRPC context. The API handler and RSC clients each
 * wrap this and provides the required context.
 *
 * @see https://trpc.io/docs/server/context
 */

/**
 * Returns the client IP as seen by our reverse proxy.
 *
 * `x-forwarded-for` looks like "forged-by-client, ..., real-client-ip": each proxy appends
 * the address it received the request from. Earlier entries can be sent by the client,
 * so only the last one (added by our proxy) can be trusted.
 *
 * shortcut: assumes exactly one reverse proxy in front; with a CDN too, use its client-IP header.
 */
function getClientIp(headers: Headers): string {
  const forwardedFor = headers.get("x-forwarded-for")
  if (!forwardedFor) return "unknown"

  const entries = forwardedFor.split(",")
  const lastEntry = entries[entries.length - 1]!
  return lastEntry.trim()
}

export const createTRPCContext = async (opts: { headers: Headers }) => {
  const c = await cookies()

  const ip = getClientIp(opts.headers)
  return {
    db: prisma,
    cookies: c,
    ip,
    ...opts,
  }
}

/**
 * 2. INITIALIZATION
 *
 * This is where the tRPC API is initialized, connecting the context and transformer. We also parse
 * ZodErrors so that you get typesafety on the frontend if your procedure fails due to validation
 * errors on the backend.
 */
const t = initTRPC.context<typeof createTRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    }
  },
})

/**
 * Create a server-side caller.
 *
 * @see https://trpc.io/docs/server/server-side-calls
 */
export const createCallerFactory = t.createCallerFactory

/**
 * 3. ROUTER & PROCEDURE (THE IMPORTANT BIT)
 *
 * These are the pieces you use to build your tRPC API. You should import these a lot in the
 * "/src/server/api/routers" directory.
 */

/**
 * This is how you create new routers and sub-routers in your tRPC API.
 *
 * @see https://trpc.io/docs/router
 */
export const createTRPCRouter = t.router

/**
 * Middleware for timing procedure execution and adding an artificial delay in development.
 *
 * You can remove this if you don't like it, but it can help catch unwanted waterfalls by simulating
 * network latency that would occur in production but not in local development.
 */
const timingMiddleware = t.middleware(async ({ next, path }) => {
  const start = Date.now()

  if (t._config.isDev) {
    // artificial delay in dev
    const waitMs = Math.floor(Math.random() * 400) + 100
    await new Promise((resolve) => setTimeout(resolve, waitMs))
  }

  const result = await next()

  const end = Date.now()
  console.log(`[TRPC] ${path} took ${end - start}ms to execute`)

  return result
})

export async function rateLimitOrThrow(
  opts: Parameters<typeof rateLimiter>[0],
) {
  try {
    await rateLimiter(opts)
  } catch {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Terlalu Banyak Request",
    })
  }
}

const authMiddleware = t.middleware(async ({ ctx, next }) => {
  const supabaseServerClient = createClient(ctx.cookies)

  const { data } = await supabaseServerClient.auth.getUser()

  if (!data.user) throw new AuthenticationError()

  await rateLimitOrThrow({
    points: 10,
    duration: 1,
    keyPrefix: "rl:auth",
    consumeKey: data.user.id,
  })

  return await next({
    ctx: {
      ...ctx,
      user: data.user,
    },
  })
})

const examMiddleware = t.middleware(async ({ ctx, next }) => {
  const token = ctx.cookies.get("xt_val")?.value

  if (!token) throw new AuthenticationError()
  let payload: { sub: string; examId: string }
  try {
    // Expiry is checked against the DB session below, so a late request can still lock the exam.
    payload = verifyJwt(token, true)
  } catch (error) {
    throw new AuthenticationError()
  }

  await rateLimitOrThrow({
    points: 10,
    duration: 1,
    keyPrefix: "rl:exam",
    consumeKey: payload.sub,
  })

  // Ambil session dari DB
  const session = await ctx.db.participantSession.findUnique({
    where: { participantId: payload.sub },
    include: {
      participant: true,
    },
  })

  if (session?.participant.lockedAt) {
    // FORBIDDEN tells the exam page the exam is over, so it sends the participant to /bye-bye.
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Anda sudah menyelesaikan pengerjaan soal!",
    })
  }

  const now = new Date()

  if (!session || session.token !== token) {
    throw new AuthenticationError()
  }

  if (session.expiredAt < now) {
    // Time is up: mark the exam finished, so the timer's own lockAnswer call still counts.
    await ctx.db.participant.update({
      where: { id: session.participantId },
      data: { lockedAt: session.expiredAt },
    })
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Waktu pengerjaan telah habis",
    })
  }

  return await next({
    ctx: {
      ...ctx,
      session,
    },
  })
})

const defaultRateLimiter = t.middleware(async ({ ctx, next }) => {
  await rateLimitOrThrow({
    points: 10,
    duration: 1,
    keyPrefix: "rl:default",
    consumeKey: ctx.ip,
  })
  return await next()
})

// A school or lab puts all its students behind one IP, so this per-IP cap is loose.
// Procedures on it must add their own per-account limit (see participantAuth.login).
const sharedIpRateLimiter = t.middleware(async ({ ctx, next }) => {
  await rateLimitOrThrow({
    points: 100,
    duration: 1,
    keyPrefix: "rl:shared-ip",
    consumeKey: ctx.ip,
  })
  return await next()
})

/**
 * Public (unauthenticated) procedure
 *
 * This is the base piece you use to build new queries and mutations on your tRPC API. It does not
 * guarantee that a user querying is authorized, but you can still access user session data if they
 * are logged in.
 */
export const publicProcedure = t.procedure.use(defaultRateLimiter)
export const sharedIpProcedure = t.procedure.use(sharedIpRateLimiter)
export const protectedProcedure = t.procedure.use(authMiddleware)

export const examProcedure = t.procedure.use(examMiddleware)
