export function generateRandomSlug(): string {
  return Math.random().toString(36).substring(2, 10);
}
