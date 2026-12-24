/** @param {string} input @returns {string | null} */
export function normalizeGitHubRepo(input) {
  const s = input.trim();
  const ssh = s.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  if (ssh) return `https://github.com/${ssh[1]}/${ssh[2]}`;
  const https = s.match(
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/,
  );
  if (https) return `https://github.com/${https[1]}/${https[2]}`;
  return null;
}
