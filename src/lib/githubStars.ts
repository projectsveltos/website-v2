// Star count of a public GitHub repository, read once at build time.
// Returns null when GitHub cannot be reached or rate limits the build, so the page
// can fall back to wording without a number instead of failing the build.

const REQUEST_TIMEOUT_MS = 5000;

export async function fetchStarCount(repo: string): Promise<number | null> {
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "website-build" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      return null;
    }
    const body = await response.json();
    return typeof body.stargazers_count === "number" ? body.stargazers_count : null;
  } catch {
    return null;
  }
}

// 610 -> "610", 1234 -> "1.2k"
export function formatCount(count: number): string {
  if (count < 1000) {
    return String(count);
  }
  return `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}
