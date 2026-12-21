export function ProjectLabel({
  name,
  repoUrl,
}: {
  name: string;
  repoUrl: string | null;
}) {
  const className = "min-w-0 max-w-full break-words text-sm text-gray-200";
  return repoUrl ? (
    <a
      data-testid="project-name"
      href={repoUrl}
      target="_blank"
      rel="noreferrer"
      aria-label={`Project: ${name} (open repository on GitHub)`}
      title={`Project: ${name} (open repository on GitHub)`}
      className={`${className} underline decoration-gray-400 underline-offset-2 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white`}
    >
      Project: {name} ↗
    </a>
  ) : (
    <p data-testid="project-name" className={className}>
      Project: {name}
    </p>
  );
}
