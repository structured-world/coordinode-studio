import { test, expect } from "@playwright/test";
test.use({ viewport: { width: 1280, height: 720 } });

// A real planner returns a textual tree. The execution total belongs to the query.
test("inspect the embedded profile and collapse the tree", async ({ page }) => {
  const url = process.env.BROWSER_TEST_EMBEDDED;
  if (!url) throw Error("A disposable embedded host is required");
  await page.goto(url);
  await page.getByLabel("Inspect graph", { exact: true }).click();
  const code = page.getByLabel("Cypher", { exact: true });
  await code.fill("PROFILE MATCH (n:Project) RETURN n LIMIT 2");
  await code.press("Control+Enter");
  const plan = page.getByLabel("Execution plan");
  await expect(plan).toContainText("Measured execution");
  await expect(plan).toContainText("Estimated cost");
  const branch = plan.getByRole("button", { name: /^Toggle / }).first();
  const lines = await plan.locator("li").count();
  await branch.click();
  expect(await plan.locator("li").count()).toBeLessThan(lines);
  await plan.getByText("Expand all").click();
  await expect(plan.locator("li")).toHaveCount(lines);
});

// Filtered traversal moves the reachable document up one position. Trace the actual path.
test("compare vector and graph results and highlight the matching source", async ({
  page,
}) => {
  const url = process.env.BROWSER_TEST_EMBEDDED;
  if (!url) throw Error("A disposable embedded host is required");
  await page.goto(url);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Inspect graph");
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const label = "Doc" + suffix,
    edge = "LINK" + suffix;
  const code = page.getByLabel("Cypher", { exact: true });
  await code.fill(
    "CREATE (a:Start)-[:" +
      edge +
      "]->(n:" +
      label +
      " {vec:[0.0,1.0]}) CREATE (b:" +
      label +
      " {vec:[1.0,0.0]}) RETURN id(a) AS root",
  );
  await code.press("Control+Enter");
  await expect(page.locator(".cn-tabs .commit")).toBeVisible();
  await click("table");
  const id = await page.locator(".cn-table tbody td").last().innerText();
  await click("Retrieval");
  await page.getByLabel("Retrieval label").selectOption(label);
  await page.getByLabel("Vector property").fill("vec");
  await page.getByLabel("Embedding").fill("[1,0]");
  await page.getByPlaceholder("Start node ID").fill(id.trim());
  await page.getByLabel("Traversal", { exact: true }).selectOption(edge);
  await click("Compare Cypher results");
  const comparison = page.getByLabel("Source rankings");
  await expect(comparison).toContainText("Vector only 1");
  await expect(comparison).toContainText("↑ 1");
  await expect(comparison).toContainText(edge);
  await click("Trace hybrid #1");
  await expect(page.locator(".cn-browser:visible")).toContainText(
    "Source · row 1",
  );
  await expect(page.locator(".cn-tabs:visible")).toContainText("1 edge");
});

// Compare the actual on-screen groups in each renderer, then frame the selected members.
test("compare and open clustered nodes in both views", async ({ page }) => {
  const url = process.env.BROWSER_TEST_EMBEDDED;
  if (!url) throw Error("A disposable embedded host is required");
  await page.goto(url);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Inspect graph");
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const code = page.getByLabel("Cypher", { exact: true });
  await code.fill(
    "UNWIND range(1,80) AS i CREATE (n:Point" + suffix + " {value:i}) RETURN n",
  );
  await code.press("Control+Enter");
  await expect(page.locator(".cn-tabs")).toContainText("80 nodes");
  await page.getByLabel("Group close nodes").selectOption("100");
  for (const view of ["2D", "3D"]) {
    await click(view);
    if (view === "3D")
      await expect(
        page.getByText("Orbit · drag", { exact: false }),
      ).toBeVisible();
    await click("Compare clusters");
    await expect(
      page.getByRole("heading", { name: "Compare clusters" }),
    ).toBeVisible();
    const left = await page
      .getByLabel("Cluster 1", { exact: true })
      .inputValue();
    expect(
      await page.getByLabel("Cluster 2", { exact: true }).inputValue(),
    ).not.toBe(left);
    await expect(
      page.getByRole("rowheader", { name: "Point" + suffix }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Zoom to group" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Compare clusters" }),
    ).toHaveCount(0);
    await click("Fit graph");
  }
});

// Definition navigation must work even before background lint catches up with typing.
test("jump to a variable definition immediately after editing", async ({
  page,
}) => {
  const url = process.env.BROWSER_TEST_EMBEDDED;
  if (!url)
    throw Error(
      "BROWSER_TEST_EMBEDDED must point to a disposable inspector host",
    );
  await page.goto(url);
  await page.getByLabel("Inspect graph", { exact: true }).click();
  const code = page.getByLabel("Cypher", { exact: true });
  await code.fill("MATCH (person) RETURN person");
  await code.press("End");
  await code.press("F12");
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe("person");
  await page.keyboard.type("entity");
  await expect(code).toHaveText("MATCH (entity) RETURN person");
});
// Distinct endpoint labels must survive grouping. On a loop the duplicate-label bug is invisible.
test("catalog topology preserves both ends of a directed link", async ({
  page,
}) => {
  const url = process.env.BROWSER_TEST_EMBEDDED;
  if (!url)
    throw Error(
      "BROWSER_TEST_EMBEDDED must point to a disposable inspector host",
    );
  await page.goto(url);
  await page.getByLabel("Inspect graph", { exact: true }).click();
  const id = crypto.randomUUID().replaceAll("-", "");
  const from = "Origin" + id,
    to = "Target" + id;
  const input = page.getByLabel("Cypher", { exact: true });
  await input.fill(
    "CREATE (a:" + from + ")-[:RELATES]->(b:" + to + ") RETURN a,b",
  );
  await input.press("Control+Enter");
  await expect(page.locator(".cn-tabs .commit")).toBeVisible();
  await page.getByRole("button", { name: "Database", exact: true }).click();
  await page.getByRole("button", { name: "Draw type links" }).click();
  const link = page.locator(".topology>div").filter({ hasText: to });
  await expect(link.locator("b")).toHaveText([from, to]);
});

// The catalog parser stores backticks literally. The index must target the actual label.
test("create an index on the selected type and inspect it", async ({
  page,
}) => {
  const url = process.env.BROWSER_TEST_EMBEDDED;
  if (!url)
    throw Error(
      "BROWSER_TEST_EMBEDDED must point to a disposable inspector host",
    );
  await page.goto(url);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Inspect graph").click();
  const name = "ix" + crypto.randomUUID().replaceAll("-", "");
  await button("Database").click();
  await button("Manage").click();
  await page.getByLabel("Object name").fill(name);
  await page.getByLabel("Target label").fill("Project");
  await page.getByLabel("Target property").fill("name" + name);
  await button("Review in editor").click();
  const code = page.getByLabel("Cypher", { exact: true });
  await expect(code).toHaveText(
    "CREATE INDEX " + name + " ON :Project(name" + name + ")",
  );
  await code.press("Control+Enter");
  await expect(page.locator(".cn-tabs")).toContainText("1 row");
  await button("Database").click();
  await button("Manage").click();
  await button("Indexes").click();
  await expect(
    page
      .locator(".cn-grid tr")
      .filter({ hasText: name })
      .getByRole("cell", { name: "Project", exact: true }),
  ).toBeVisible();
});

// Paging must use the previous ID cursor. Reopening an older result must not replay writes.
test("page by ID, reopen a draft and restore a result", async ({ page }) => {
  const url = process.env.BROWSER_TEST_EMBEDDED;
  if (!url)
    throw Error(
      "BROWSER_TEST_EMBEDDED must point to a disposable inspector host",
    );
  await page.goto(url);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Inspect graph");
  const label = "Page" + crypto.randomUUID().replaceAll("-", "");
  const code = page.locator('.cn-browser:visible [aria-label="Cypher"]');
  await code.fill(
    "UNWIND range(1,54) AS i CREATE (n:" +
      label +
      " {value:i}) RETURN count(n)",
  );
  await code.press("Control+Enter");
  await expect(page.locator(".cn-tabs .commit")).toBeVisible();
  await click("Find");
  await page.getByLabel("Find label").selectOption(label);
  await click("Find nodes");
  const tabs = page.locator(".cn-tabs:visible");
  await expect(tabs).toContainText("50 nodes");
  await click("Append 50");
  await expect(tabs).toContainText("54 nodes");
  await expect(page.getByRole("button", { name: "Append 50" })).toHaveCount(0);
  await click("Results");
  await page.getByText("Open snapshot").nth(1).click();
  await expect(tabs).toContainText("50 nodes");
  await click("Next 50 →");
  await expect(tabs).toContainText("4 nodes");
  await click("Library");
  await page.getByLabel("Collection name").fill(label);
  await click("Save collection");
  await click("Open");
  await expect(code).toContainText("id(n) >");
  await expect(tabs).toContainText("0 nodes");
  await click("Results");
  await page.getByText("Open snapshot").nth(2).click();
  await expect(tabs).toContainText("50 nodes");
});

// Results are snapshots, and highlighting a retrieved source is not a shortest-path claim.
test("trace a returned source and share favorites across independent drafts", async ({
  page,
}) => {
  const url = process.env.BROWSER_TEST_EMBEDDED;
  if (!url)
    throw Error(
      "BROWSER_TEST_EMBEDDED must point to a disposable inspector host",
    );
  await page.goto(url);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Inspect graph");
  await click("New query tab");
  const code = page.locator('.cn-browser:visible [aria-label="Cypher"]');
  const query = "MATCH (n) RETURN n, $score AS score LIMIT 1";
  await code.fill(query);
  await click("Add favorite");
  await click("Query 1");
  await click("Query history");
  await page
    .locator(".cn-history .favorite")
    .filter({ hasText: query })
    .click();
  await code.press("Control+Enter");
  await page.getByLabel("$score", { exact: true }).fill("0.84");
  await click("Apply and run");
  await expect(page.locator(".cn-tabs:visible")).toContainText("1 node");
  await click("Retrieval");
  await expect(page.locator(".cn-lab article")).toContainText("score · 0.84");
  await click("Highlight on graph");
  await expect(page.locator(".cn-browser:visible")).toContainText(
    "Source · row 1",
  );
});
