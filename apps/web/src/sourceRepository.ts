function resolveSourceRepositoryUrl(value: string | undefined): string {
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:") return url.href;
    } catch {
      // Use the upstream repository if the configured URL is invalid.
    }
  }

  return "https://github.com/chebukeks/type-club-monorepo";
}

export const sourceRepositoryUrl = resolveSourceRepositoryUrl(import.meta.env.VITE_SOURCE_REPOSITORY_URL);
