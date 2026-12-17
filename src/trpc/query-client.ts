import { defaultShouldDehydrateQuery, QueryClient } from "@tanstack/react-query"
import SuperJSON from "superjson"

export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        retry: 1,
        staleTime: 2 * 60 * 1000,
      },
      mutations: {
        // A rate-limited call never ran, so retrying it cannot apply it twice; keeps answers from being dropped.
        retry: (failureCount, error) =>
          failureCount < 3 &&
          (error as { data?: { code?: string } }).data?.code ===
            "TOO_MANY_REQUESTS",
      },

      dehydrate: {
        serializeData: SuperJSON.serialize,
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) ||
          query.state.status === "pending",
      },
      hydrate: {
        deserializeData: SuperJSON.deserialize,
      },
    },
  })
