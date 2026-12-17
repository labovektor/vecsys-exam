"use client"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useExam } from "@/hooks/use-exam"
import { Bucket } from "@/lib/supabase/bucket"
import { createClient } from "@/lib/supabase/client"
import { useTRPC } from "@/trpc/react"
import { useMutation } from "@tanstack/react-query"
import { Check } from "lucide-react"
import React from "react"
import { toast } from "sonner"

// Same limit the server checks in exam.saveAnswer.
const MAX_FILE_SIZE = 10 * 1024 * 1024

const FileAnswerForm = () => {
  const [file, setFile] = React.useState<File>()
  const [isUploading, setIsUploading] = React.useState(false)
  const { focusedQuestion, saveAnswer, answers, isSaving } = useExam()
  const trpc = useTRPC()
  const createUploadUrl = useMutation(
    trpc.exam.createAnswerUploadUrl.mutationOptions(),
  )

  const upload = async () => {
    if (!focusedQuestion || !file) return
    if (file.size > MAX_FILE_SIZE) {
      toast.error("Ukuran file tidak boleh lebih dari 10MB")
      return
    }

    setIsUploading(true)
    try {
      const { path, token } = await createUploadUrl.mutateAsync({
        questionId: focusedQuestion.id,
      })
      const supabase = await createClient()
      const { error } = await supabase.storage
        .from(Bucket.ANSWER)
        .uploadToSignedUrl(path, token, file, {
          contentType: "application/pdf",
          cacheControl: "3600",
        })
      if (error) throw error

      saveAnswer(focusedQuestion.id, { answerFile: path })
      setFile(undefined)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengunggah file")
    } finally {
      setIsUploading(false)
    }
  }

  const disabled = isSaving || isUploading
  return (
    <>
      <div className="flex gap-2">
        <Input
          onChange={(e) => setFile(e.target.files?.[0])}
          type="file"
          accept="application/pdf"
          disabled={disabled}
          className="max-w-md"
        />
        <Button size="icon" disabled={disabled || !file} onClick={upload}>
          <Check />
        </Button>
      </div>
      <span>Jawaban Saat Ini: </span>
      {focusedQuestion && answers[focusedQuestion?.id]?.answerFile ? (
        <a
          href={answers[focusedQuestion?.id]?.answerFile}
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          Lihat Jawaban
        </a>
      ) : (
        "-"
      )}
    </>
  )
}

export default FileAnswerForm
