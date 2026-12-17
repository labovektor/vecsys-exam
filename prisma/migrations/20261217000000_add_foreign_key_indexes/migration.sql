-- CreateIndex
CREATE INDEX "Exam_userId_idx" ON "Exam"("userId");

-- CreateIndex
CREATE INDEX "Participant_examId_idx" ON "Participant"("examId");

-- CreateIndex
CREATE INDEX "Section_examId_idx" ON "Section"("examId");

-- CreateIndex
CREATE INDEX "Question_sectionId_idx" ON "Question"("sectionId");

-- CreateIndex
CREATE INDEX "MultipleChoiceOption_questionId_idx" ON "MultipleChoiceOption"("questionId");

-- CreateIndex
CREATE INDEX "ParticipantAnswer_questionId_idx" ON "ParticipantAnswer"("questionId");

