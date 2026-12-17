import { loginSchema } from "@/features/participant-auth/schema"
import { createTRPCRouter, rateLimitOrThrow, sharedIpProcedure } from "../trpc"
import { isBefore } from "date-fns"
import { appendActivityLog } from "@/lib/logger"
import { createJwt, verifyJwt } from "@/lib/jwt"
import { AuthenticationError } from "@/use-cases/errors"

// Short-lived proof that email + passcode were checked. loginAction reads it to start the exam.
export const PRE_LOGIN_COOKIE = "xt_pre"
const PRE_LOGIN_SECONDS = 10 * 60

export const participantAuthRouter = createTRPCRouter({
  login: sharedIpProcedure
    .input(loginSchema)
    .mutation(async ({ ctx, input }) => {
      const { db } = ctx
      // Per-email limit, so a shared school IP does not lock out the whole class.
      await rateLimitOrThrow({
        points: 10,
        duration: 1,
        keyPrefix: "rl:login",
        consumeKey: input.email,
      })
      const participants = await db.participant.findMany({
        where: {
          email: input.email,
        },
        include: {
          exam: true,
        },
      })

      const participant = participants.find(
        (p) => p.exam.passcode === input.examCode,
      )
      if (!participant) {
        throw new Error("Email atau kode tidak valid")
      }

      // Validate if participant is locked
      if (participant.lockedAt) {
        throw new Error("Anda sudah mengerjakan ujian ini")
      }

      const now = new Date()

      // Validate if exam is still axtive and not yet ended
      if (!participant.exam.isActive) {
        throw new Error("Ujian belum dimulai")
      }
      if (
        isBefore(now, participant.exam.startTime) ||
        isBefore(participant.exam.endTime, now)
      ) {
        throw new Error("Ujian belum dimulai atau sudah selesai")
      }

      await appendActivityLog({
        examId: participant.examId,
        participantId: participant.id,
        type: "login_exam",
      })

      ctx.cookies.set(
        PRE_LOGIN_COOKIE,
        createJwt(participant.id, participant.examId, PRE_LOGIN_SECONDS),
        {
          httpOnly: true,
          secure: true,
          sameSite: "lax",
          maxAge: PRE_LOGIN_SECONDS,
        },
      )
    }),

  getExam: sharedIpProcedure.query(async ({ ctx }) => {
    const { db } = ctx
    const token = ctx.cookies.get(PRE_LOGIN_COOKIE)?.value
    if (!token) throw new AuthenticationError()

    let participantId: string
    try {
      participantId = verifyJwt(token).sub
    } catch {
      throw new AuthenticationError()
    }

    const participant = await db.participant.findFirst({
      where: {
        id: participantId,
      },
      include: {
        // Only what the confirm page shows: never the passcode.
        exam: {
          select: {
            title: true,
            description: true,
            startTime: true,
            endTime: true,
            duration: true,
          },
        },
      },
    })

    if (!participant) {
      throw new Error("Participant not found")
    }

    await appendActivityLog({
      examId: participant.examId,
      participantId: participant.id,
      type: "access_exam",
    })

    return participant.exam
  }),
})
