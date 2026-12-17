import z from "zod"
import { createTRPCRouter, examProcedure } from "../trpc"
import { TRPCError } from "@trpc/server"
import { supabaseAdminClient } from "@/lib/supabase/server"
import { Bucket } from "@/lib/supabase/bucket"
import {
  saveAnswerSchema,
  type AnswerRecordSchemaType,
} from "@/features/exam/schema"
import { getRedisClient } from "@/lib/redis"
import { activityLogtype, appendActivityLog } from "@/lib/logger"
import type { ExamWithSectionQuestionAttr } from "@/features/types"
import superjson from "superjson"

export const MAX_FILE_SIZE_FILE = 10 * 1024 * 1024

const answerFilePrefix = (participantId: string, questionId: string) =>
  `answer-${participantId}-${questionId}-`

export const examRouter = createTRPCRouter({
  // The browser uploads the answer PDF straight to Supabase with this token, so the file never passes through this server.
  createAnswerUploadUrl: examProcedure
    .input(z.object({ questionId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { db, session } = ctx

      const question = await db.question.findFirst({
        where: {
          id: input.questionId,
          section: { examId: session.participant.examId, type: "FILE_ANSWER" },
        },
        select: { id: true },
      })
      if (!question) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Soal tidak ditemukan",
        })
      }

      // A new name per upload: the token stays valid for 2 hours, so a fixed name
      // would let a file be replaced after the exam is locked.
      const path = `${answerFilePrefix(session.participantId, question.id)}${crypto.randomUUID()}.pdf`
      const { data, error } = await supabaseAdminClient.storage
        .from(Bucket.ANSWER)
        .createSignedUploadUrl(path)
      if (error) throw new Error(error.message)

      return { path: data.path, token: data.token }
    }),

  getSession: examProcedure.query(({ ctx }) => {
    return {
      session: ctx.session,
      current_timestamp: new Date(),
    }
  }),

  getExam: examProcedure.query(async ({ ctx }) => {
    const examId = ctx.session.participant.examId
    const redis = getRedisClient()
    // New key: entries cached as plain JSON under the bare examId do not parse with superjson.
    const cacheKey = `exam:${examId}`

    await appendActivityLog({
      examId,
      participantId: ctx.session.participant.id,
      type: "access_exam",
    })

    // shortcut: admin edits reach participants only after the TTL (exam duration); delete the key on edit if that matters.
    // superjson keeps the Date fields and the return type that JSON.parse would lose.
    const examRedis = await redis.get(cacheKey)
    if (examRedis) {
      return superjson.parse<ExamWithSectionQuestionAttr>(examRedis)
    }

    const exam = await ctx.db.exam.findFirst({
      where: {
        id: examId,
      },
      include: {
        sections: {
          orderBy: {
            createdAt: "asc",
          },
          include: {
            questions: {
              include: {
                QuestionAttr: true,
                MultipleChoiceOption: true,
              },
              orderBy: {
                number: "asc",
              },
            },
          },
        },
      },
    })

    if (!exam) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Ujian tidak ditemukan",
      })
    }

    await redis.setex(cacheKey, exam.duration * 60, superjson.stringify(exam))

    return exam
  }),

  saveAnswer: examProcedure
    .input(
      z.object({
        questionId: z.string(),
        answer: saveAnswerSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { db, session } = ctx

      // answerFile is the storage path the browser uploaded to (see createAnswerUploadUrl).
      let answerFileUrl: string | undefined = undefined
      if (input.answer.answerFile) {
        const path = input.answer.answerFile
        const prefix = answerFilePrefix(session.participantId, input.questionId)
        if (
          !path.startsWith(prefix) ||
          !/^[0-9a-f-]{36}\.pdf$/.test(path.slice(prefix.length))
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "File jawaban tidak valid",
          })
        }

        const storage = supabaseAdminClient.storage.from(Bucket.ANSWER)
        const { data: file, error } = await storage.info(path)
        if (error) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "File jawaban belum terunggah",
          })
        }
        // The browser uploaded the file itself, so its size and type are checked here.
        if (
          (file.size ?? 0) > MAX_FILE_SIZE_FILE ||
          file.contentType !== "application/pdf"
        ) {
          await storage.remove([path])
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "File harus PDF dan tidak lebih dari 10MB",
          })
        }
        // shortcut: the previous file of a replaced answer stays in the bucket; delete it here if storage grows.
        answerFileUrl = storage.getPublicUrl(path).data.publicUrl
      }

      await appendActivityLog({
        examId: session.participant.examId,
        participantId: session.participant.id,
        type: "add_answer",
        info: input.questionId,
      })

      return db.participantAnswer.upsert({
        where: {
          participantId_questionId: {
            participantId: session.participantId,
            questionId: input.questionId,
          },
        },
        update: {
          answerText: input.answer.answerText,
          answerFile: answerFileUrl,
          optionId: input.answer.optionId,
        },
        create: {
          participantId: session.participantId,
          questionId: input.questionId,
          answerText: input.answer.answerText,
          answerFile: answerFileUrl,
          optionId: input.answer.optionId,
        },
      })
    }),

  getAnswers: examProcedure.query(async ({ ctx }) => {
    const { db, session } = ctx

    const answers = await db.participantAnswer.findMany({
      where: {
        participantId: session.participantId,
      },
    })

    // Create records for each question
    const records: AnswerRecordSchemaType = {}
    answers.forEach((answer) => {
      records[answer.questionId] = {
        answerText: answer.answerText ?? undefined,
        answerFile: answer.answerFile ?? undefined,
        optionId: answer.optionId ?? undefined,
      }
    })

    return records
  }),

  removeAnswer: examProcedure
    .input(z.object({ questionId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { db, session } = ctx

      await appendActivityLog({
        examId: session.participant.examId,
        participantId: session.participant.id,
        type: "undo_answer",
        info: input.questionId,
      })

      return db.participantAnswer.delete({
        where: {
          participantId_questionId: {
            participantId: session.participantId,
            questionId: input.questionId,
          },
        },
      })
    }),

  lockAnswer: examProcedure.mutation(async ({ ctx }) => {
    const { db, session } = ctx

    await appendActivityLog({
      examId: session.participant.examId,
      participantId: session.participant.id,
      type: "lock_answer",
    })
    return db.participant.update({
      where: {
        id: session.participantId,
      },
      data: {
        lockedAt: new Date(),
      },
    })
  }),

  appendAdditionalLog: examProcedure
    .input(
      z.object({
        type: activityLogtype,
        info: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await appendActivityLog({
        examId: ctx.session.participant.examId,
        participantId: ctx.session.participant.id,
        type: input.type,
        info: input.info,
      })
    }),
})
