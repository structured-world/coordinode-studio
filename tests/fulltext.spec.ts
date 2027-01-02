import { test, expect } from "@playwright/test";
import { searchLiteral } from "../src/cypher/ranking";
test.use({ viewport: { width: 1280, height: 720 } });

// Quoted search syntax and parameter-like words must round-trip as one literal.
test("preserve quotes and backslashes in a search literal", async ({
  page,
}) => {
  const url = process.env.BROWSER_TEST_EMBEDDED;
  if (!url) throw Error("A disposable embedded host is required");
  await page.goto(url);
  await page.getByLabel("Inspect graph", { exact: true }).click();
  const code = page.getByLabel("Cypher", { exact: true });
  const input = "O'Brien \\' \"two words\" $name // end\\";
  await code.fill("RETURN " + searchLiteral(input) + " AS phrase");
  await code.press("Control+Enter");
  await expect(
    page.getByRole("cell", { name: input, exact: true }),
  ).toBeVisible();
});

// The planner extracts a literal text_match predicate. A bound string silently loses hits.
test("compare a text index match against two vector candidates", async ({
  page,
}) => {
  const url = process.env.BROWSER_TEST_EMBEDDED;
  if (!url) throw Error("A disposable disk-backed embedded host is required");
  await page.goto(url);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Inspect graph");
  const label = "Paper" + crypto.randomUUID().replaceAll("-", "");
  const code = page.getByLabel("Cypher", { exact: true });
  const run = async (statement: string) => {
    await code.fill(statement);
    await code.press("Control+Enter");
    await expect(page.locator(".cn-tabs .metrics")).toBeVisible();
  };
  await run(
    `CREATE (a:${label} {title:'Hybrid ranking',vec:[0.5,0.2]}) CREATE (b:${label} {title:'Simulation',vec:[0.9,0.1]}) RETURN a,b`,
  );
  await run(`CREATE TEXT INDEX idx${label} ON :${label}(title) LANGUAGE "en"`);
  await expect(page.getByRole("cell", { name: "idx" + label })).toBeVisible();
  await click("Retrieval");
  await page.getByLabel("Retrieval label").selectOption(label);
  await page.getByLabel("Vector property").fill("vec");
  await page.getByLabel("Embedding").fill("[1,0]");
  await page.getByPlaceholder("Text property").fill("title");
  await page.getByPlaceholder("Search text").fill("hybrid");
  await click("Compare Cypher results");
  const comparison = page.getByLabel("Source rankings");
  await expect(comparison).toContainText("Both 1");
  await expect(comparison).toContainText("Vector only 1");
  await expect(comparison).toContainText("↑ 1");
  await expect(comparison).toContainText(/BM25\s+0\.\d+/);
  await click("Trace hybrid #1");
  await expect(page.locator(".cn-browser:visible")).toContainText(
    "Source · row 1",
  );
});
