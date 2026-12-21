import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { ProjectLabel } from "../app/components/ProjectLabel";

test("project label is a link only when a repository is set", () => {
  const name = "A long project name";
  const unlinked = renderToStaticMarkup(
    <ProjectLabel name={name} repoUrl={null} />,
  );
  assert.match(unlinked, /<p[^>]*>Project: A long project name<\/p>/);
  assert.doesNotMatch(unlinked, /<a/);
  const linked = renderToStaticMarkup(
    <ProjectLabel name={name} repoUrl="https://github.com/example/project" />,
  );
  assert.match(linked, /<a[^>]*href="https:\/\/github\.com\/example\/project"/);
  assert.match(linked, /open repository on GitHub/);
  assert.match(linked, /Project: A long project name/);
});
