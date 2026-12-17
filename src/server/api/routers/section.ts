import z from "zod"
import { createTRPCRouter, protectedProcedure } from "../trpc"
import {
  addSectionSchema,
  updateSectionSchema,
} from "@/features/question/schema"
import type { SectionType } from "../../../../prisma/generated/enums"
import { assertExamOwner, bySection } from "../ownership"

export const sectionRouter = createTRPCRouter({
  getSections: protectedProcedure
    .input(
      z.object({
        examId: z.string(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const { db } = ctx
      await assertExamOwner(db, ctx.user.id, { id: input.examId })

      return db.section.findMany({
        where: {
          examId: input.examId,
        },
        include: {
          questions: {
            include: {
              MultipleChoiceOption: true,
            },
          },
        },
        orderBy: {
          createdAt: "asc",
        },
      })
    }),
  addSection: protectedProcedure
    .input(addSectionSchema)
    .mutation(async ({ ctx, input }) => {
      const { db } = ctx
      await assertExamOwner(db, ctx.user.id, { id: input.examId })

      return db.section.create({
        data: {
          title: input.title,
          type: input.type as SectionType,
          correctPoint: input.correctPoint,
          wrongPoint: input.wrongPoint,
          passPoint: input.passPoint,
          examId: input.examId,
        },
      })
    }),

  updateSection: protectedProcedure
    .input(updateSectionSchema)
    .mutation(async ({ ctx, input }) => {
      const { db } = ctx
      await assertExamOwner(db, ctx.user.id, bySection(input.id))

      return db.section.update({
        where: {
          id: input.id,
        },
        data: {
          title: input.title,
          type: input.type as SectionType,
          correctPoint: input.correctPoint,
          wrongPoint: input.wrongPoint,
          passPoint: input.passPoint,
        },
      })
    }),

  deleteSection: protectedProcedure
    .input(
      z.object({
        id: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { db } = ctx
      await assertExamOwner(db, ctx.user.id, bySection(input.id))

      return db.section.delete({
        where: {
          id: input.id,
        },
      })
    }),
})
