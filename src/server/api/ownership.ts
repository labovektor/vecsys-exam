import type { Prisma } from "../../../prisma/generated/client"
import type { prisma } from "@/server/db"
import { NotFoundError } from "@/use-cases/errors"

/**
 * Throws unless an exam matching `where` belongs to `userId`.
 * Call it before any read, write or upload in an admin procedure.
 */
export async function assertExamOwner(
  db: typeof prisma,
  userId: string,
  where: Prisma.ExamWhereInput,
) {
  const exam = await db.exam.findFirst({
    where: { ...where, userId },
    select: { id: true },
  })
  if (!exam) throw new NotFoundError()
}

// `where` shapes for records that hang under an exam.
export const bySection = (id: string): Prisma.ExamWhereInput => ({
  sections: { some: { id } },
})
export const byQuestion = (id: string): Prisma.ExamWhereInput => ({
  sections: { some: { questions: { some: { id } } } },
})
export const byOption = (
  id: string,
  questionId?: string,
): Prisma.ExamWhereInput => ({
  sections: {
    some: {
      questions: {
        some: { MultipleChoiceOption: { some: { id, questionId } } },
      },
    },
  },
})
export const byParticipant = (id: string): Prisma.ExamWhereInput => ({
  Participant: { some: { id } },
})
