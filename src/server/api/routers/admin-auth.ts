import { forgotPasswordSchema } from "@/features/admin-auth/schema"
import { getBaseUrl } from "@/lib/get-base-url"
import { supabaseAdminClient } from "@/lib/supabase/server"
import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
} from "@/server/api/trpc"
import z from "zod"

// Sign-in and sign-up happen in the browser. Never call per-user auth methods on
// supabaseAdminClient: it is shared by the whole server, and a session on it replaces the service-role key.
export const adminAuthRouter = createTRPCRouter({
  get: protectedProcedure.query(async ({ ctx }) => {
    const { user } = ctx

    return {
      id: user.id,
      email: user.email,
      name: user.user_metadata.name,
    }
  }),

  update: protectedProcedure
    .input(
      z.object({
        name: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { error } = await supabaseAdminClient.auth.admin.updateUserById(
        ctx.user.id,
        { user_metadata: { name: input.name } },
      )
      if (error) throw new Error(error.message)
    }),

  resetPasswordReq: publicProcedure
    .input(forgotPasswordSchema)
    .mutation(async ({ input }) => {
      return supabaseAdminClient.auth.resetPasswordForEmail(input.email, {
        redirectTo: getBaseUrl() + "/reset-password",
      })
    }),
})
