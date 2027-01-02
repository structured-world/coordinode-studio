# CoordiNode Studio

**The Development Environment for Graph-Native AI Systems**

Explore a CoordiNode graph, build Cypher queries and edit records in a Vue 3,
Quasar and Pinia workspace. Run the standalone app against a gRPC-Web endpoint
or compile the inspector into a local development host.

![CoordiNode Studio showing the Search API service, its dependencies in 3D, the schema and the selected node's properties](docs/studio.png)

## Start Studio

Use Node.js 26, npm and the Protocol Buffers compiler (`protoc`).

```sh
git submodule update --init contracts
npm ci
npm run dev -- --hostname 127.0.0.1
```

Open the URL printed by Quasar CLI. Enter the gRPC-Web base URL and namespace,
or supply the URL through `VITE_COORDINODE_URL` at build time. The generated
protobuf-ts client uses binary gRPC-Web for Cypher and schema requests and
sends `x-coordinode-namespace` on each call. The endpoint must allow the
page's origin. Switching the URL or namespace clears the current result.

For a native gRPC test server listening on 127.0.0.1 port 27480, run
`structured-proxy -c integrations/proxy.yaml` here after generation.
The example uses structured-proxy 9.2.0 and exposes gRPC-Web at
`http://127.0.0.1:27481`. It provides no authentication. **Use disposable
data. Cypher can commit writes and deletes immediately.**

Choose **Relationships** and press Ctrl+Enter or Cmd+Enter, or try this query.

```cypher
MATCH p = (a)-[r]->(b) RETURN p, a, r, b LIMIT 50
```

Return the path for direction and parallel edge identity and the variables
for their properties. A scalar result opens the table.

## Work with queries

- Each tab has its own draft, parameters, graph, table and plan. Double-click
  the tab name to rename it. Use **Parameters** to bind a string, int64,
  float, boolean, timestamp in microseconds or a vector such as `[0.2,0.8]`.
  Running a statement with missing values opens the form first.
  **Saved parameter sets** stores typed values on this device for reuse across
  statements in the same workspace. Loading checks the required names and
  copies only matching parameters into the form. Review them before running.
- **Plan options** prepares EXPLAIN or PROFILE. Inspect the operator tree,
  index access, planner suggestions and possible cost drivers. PROFILE runs
  the statement once, including any writes. The chart compares estimated
  output and duration to the returned row count and engine time when supplied.
  Operator warnings are inspection hints. Actual timing is query-wide.
- **Format** (Shift+Alt+F), diagnostics and completion (Ctrl+Space) use the
  [CoordiNode Cypher parser](https://github.com/structured-world/coordinode-cypher)
  in a lazy WebAssembly worker. Type a dot after a variable for properties
  from its projected type. CALL and YIELD use the current procedure catalog.
  Hover a variable or press F12 to inspect its definition. Diagnostics are
  advisory. The database validates and authorizes every statement.
- **Library** saves a named query and its parameters, or all tabs. Opening
  a collection restores drafts without executing them. Import and export
  JSON for sharing. Both exported files and local storage contain literal
  values in clear text. Keep credentials and sensitive data out of them.
- **Results** compares two snapshots as typed rows, accounting for duplicates.
  Filter added and removed rows by value or change. Open a snapshot in a
  new tab without running it again. The history is in memory,
  up to 20 runs with a 2,500-row budget for earlier runs. **Raw** shows the
  browser's projected rows and statement statistics.
- **Find** searches the database by ID or exact property value, displays
  value frequencies and pages through nodes in ascending ID order, 50 at
  a time. **Next 50** replaces the result. **Append 50** keeps the loaded
  graph and adds the next page. Each page is a new read. The combined result
  is not a single database snapshot. Elapsed time accumulates and statement
  statistics refer to the last page. Local phrases such as `Count Project`,
  `Find Project where name is Atlas` and `Show Person connected to Project`
  create editable queries from schema names.

## Database tools

- **Schema** compares declared fields and revisions to a locally saved
  baseline, flags contradictory scalar types in the current result and
  draws the 200 most frequent directed label combinations. Computing
  these counts can scan the graph.
- **Manage** prepares index, constraint, type, schema mode, namespace and
  role statements for review. Choose the vector metric and dimensions or
  the text index language. Press **Run** to submit a statement. Filter
  definitions by family or state. The inspector reads the embedded
  catalog. The server lists constraints, builds, checks and copies and
  supports checking, rebuilding and cancelling index jobs. An index's
  definition state alone does not establish serving readiness.
- **Monitor** reads storage counts, relationship totals, sessions,
  transactions, change streams, triggers and query advice. Select a session
  to inspect its attached transactions on the same member. The second read
  may reflect changes since the session listing. The embedded host reports approximate disk
  usage and sampled fan-out. The server adapter also requests cluster and
  health status. Results depend on the services and permissions available.
- **Retrieval** compares a vector query and a graph or text filtered query.
  Open either result and highlight a source row to see its nodes and paths.
  Cypher text filtering requires a text index. The planner requires a literal
  for `text_match`, so the escaped search text appears in query history.
  The hybrid column shows BM25 separately from the vector score. Filtering
  preserves vector ordering.
  Server rankings use independent vector, hybrid and text calls. A hybrid
  search traverses from a start node. The server returns a separate text
  score. Compare overlapping and unique nodes by ID. Rank changes use the
  first matching row. Each returned path stays available through **Trace**.
  Longer bars mean closer matches within the observed vector score range.
  Text scores use their own scale. The viewer shows reported index health
  and cannot infer internal HNSW candidates or rank fusion weights.

## Explore the data

- **Schema Explorer** lists labels, relationship types and their fields.
  Select a type for a sample query. Press Ctrl+Space in the CodeMirror editor
  for suggestions from the live schema.
- **Build query** constructs a node or relationship pattern with a property
  filter and a row limit. Use **ID field** if a property holds a target node ID.
  Use **Link record** to show a record between an incoming and an outgoing
  relationship as one arrow. Only unambiguous pairs in the loaded result
  are folded. Dashed arrows represent derived links. **Show stored graph**
  reveals the underlying records without a write.
- **Graph** uses Cytoscape.js in 2D and Three.js with a 3D force layout in
  WebGL 2. Drag the background to rotate in 3D. Zoom out to combine nearby
  nodes into counted circles or spheres. With at least two groups, choose
  **Compare clusters** for label distributions and visible internal, incoming
  and outgoing links. Zoom to either group. These groups describe proximity
  on screen at the current zoom. The grouping distance is measured
  in screen pixels and changes with the camera. The ring shows the mix of
  colors. Zoom in or select a group to inspect its members. Selected and
  pinned nodes stay separate. Grouping never changes database records.
- Choose a property under **Color by**, filter by a value or click a type
  to style its color, size and caption. Search the result index by type,
  value or ID. Select a node to expand by direction and relationship type.
  Collapse the last expansion or find a shortest path up to ten hops.
  Expansion reads the database again and can observe later commits.
- **Facts** presents projected properties and links as subject, predicate
  and object triples. This view uses the current property graph and Cypher.
  **Table** keeps the original query rows for sorting and filtering.
  Export the graph as PNG or SVG and results as JSON or CSV.
- **Save layout** persists 2D positions, pins, styles and display settings
  in local browser storage. History keeps 30 distinct queries in memory.
  Favorites persist as plain text in the workspace, including query literals.
- Prefix a query with `EXPLAIN` to see the plan without executing the query.
  `PROFILE` requests the plan and **executes the statement once, including
  writes**. Timing and rows refer to the whole statement. Operator costs
  are estimates.

## Edit records

Create nodes with typed fields or connect existing nodes. **Edit properties**
loads the current node and its version together. The editor supports existing
strings, booleans, signed 64-bit integers, finite floats and timestamps in Unix
microseconds. Standalone saves use a single parameterized statement on a server
with `recordVersion` support.

```cypher
MATCH (n) WHERE id(n) = $node AND recordVersion(n) = $rev
SET n += $patch RETURN n
```

After a conflict, **Reload** reads the latest values. **Use draft** restores
a compatible field for review before saving. Relationship edits check the
original values of the changed properties. Parallel edges require an identifying
scalar key. After a lost response, query the data before repeating a write.

With **Track writes** enabled, the server adapter attaches an operation
reference to recognized Cypher writes. This requires OperationService,
Web Locks and local storage. **Database / Operations** checks an outstanding
reference after a lost response. An unknown operation can still commit.
**Exclude if undecided** requests a final decision from the server. A retired
reference has no recoverable outcome. The browser never resubmits the write
automatically. Classification is advisory and does not cover separate
management RPCs. Keep the same endpoint, namespace and account for recovery.

## Install in another Quasar app

Run `npm install @structured-world/coordinode-studio` in the Quasar app.

Upgrading from `@structured-world/coordinode-browser`? Replace the old
dependency and switch both the component and stylesheet imports below.
Keep the same workspace identifier and origin to retain local data.
The `GraphBrowser` and `DevPanel` exports are unchanged.

The package includes ES modules, declarations, styles and both RPC clients.
The host needs no contract checkout or protocol compiler. Keep Vue 3.5,
Quasar 2.18.6 or newer in the 2.x series, and Pinia 3.0.4 or 4 in the host.
Enable `material-icons` in Quasar's `extras` and initialize Pinia normally.

For an embedded development database, render the panel alongside the
router view. Serve the inspector RPCs on the same origin. Use a dedicated
loopback test host with a fresh disposable database. The inspector executes
arbitrary Cypher, including writes, outside application access checks.

```vue
<script setup lang="ts">
import { DevPanel } from "@structured-world/coordinode-studio";
import "@structured-world/coordinode-studio/style.css";
</script>

<template>
  <router-view />
  <DevPanel host="Test database" />
</template>
```

For a full page, mount `GraphBrowser` in a container with a height. Multiple
instances can share Pinia. Remount on changes of endpoint, namespace or user,
and scope the workspace key to all three. Serve the emitted language worker
as JavaScript alongside the bundle. Allow same-origin workers and WebAssembly
compilation (`'wasm-unsafe-eval'` in `script-src` for a restrictive CSP).

```vue
<script setup lang="ts">
import { computed } from "vue";
import { GraphBrowser, server } from "@structured-world/coordinode-studio";
import "@structured-world/coordinode-studio/style.css";

const props = defineProps<{ endpoint: string; namespace: string }>();
const connection = computed(() => server(props.endpoint, props.namespace));
const database = computed(() => JSON.stringify([props.endpoint, props.namespace]));
</script>

<template>
  <div style="height: 100dvh">
    <GraphBrowser
      :key="database"
      :source="namespace"
      :workspace="database"
      v-bind="connection"
    />
  </div>
</template>
```

Both `server(url, namespace)` and `embedded()` provide the connection props
`execute`, `schema`, `explain` and `editor`. For an injected connection,
`execute(query, signal, parameters?)` returns `{ rows, committed, executionMs? }`.
Derive the commit flag from the engine's commit timestamp. The other three
callbacks are optional. Use a distinct workspace key per database.
`DevPanel` wraps the embedded connection in a dialog with an **Inspect graph**
button and takes a `host` label. The optional `tools` prop supplies database
reports and retrieval. A host may set `tools.suggestCypher(question, schema,
signal)` to return a draft from its own assistant. Only explicit requests use
this hook. The component includes no hosted AI service.

Pass `read-only` to either component to hide editing actions and block
recognized writes. Enforce access on the server or embedded host. The UI
cannot authorize a query. Use `server(url, namespace, options)` with
`apiKey: () => currentKey` for direct HTTPS access or `token: () => accessToken`
for a host-managed bearer gateway. The host owns sign-in, renewal and
revocation. For tracked writes set `trackWrites: true` and a stable non-secret
`account`. Credentials are read for requests and redirects are rejected.

Use the `audit` option, `embedded(audit)` or the panel's `audit` prop to
observe RPC method, outcome, duration, time and statement category. Activity
keeps 100 entries per connection in memory. An authoritative audit trail
requires server-side recording. Restrict allowed origins on the server.

## Compile a development panel into a Rust host

**Use a dedicated loopback test host that creates a fresh disposable database.**
The inspector runs arbitrary Cypher directly against the open database, bypassing
application rules. Mount the service only in that test host. Hiding the UI does
not disable the RPCs. Keep both out of production and shared database hosts.
The inspector rejects browser requests marked as originating at another site
or origin. With `graph_inspector::service_with_access(run,
graph_inspector::AccessMode::ReadOnly, None)` it rejects patch requests and
only executes statements the host engine classifies as reads.

**Do not rely on this mode to prevent mutations with Embed 0.21.1.** That
version can classify `MERGE NODES` and trigger changes as reads. Use a
disposable database even when editing controls are hidden.

The bridge uses CoordiNode Embed 0.21.1. Its callback borrows the host's
`Database`, so both must resolve the same crate version and source. Run
`cargo tree --features graph-panel -i coordinode-embed` in the host to check.
Hosts using 0.20 can use the [0.20 bridge](https://github.com/structured-world/coordinode-studio/tree/80ea3c8330e212fd22513de9a3412852bed8028e/bridge)
from that repository revision.

1. Check out Studio with its contracts and run `npm ci` and
   `npm run build:panel` before compiling Rust. The bridge embeds the resulting
   CSS and JavaScript. Rebuild the panel and the host after UI changes.
2. Add the optional dependency to the host crate, adjusting its path.
   Cargo needs the checkout to resolve a path dependency even when disabled.

```toml
[features]
graph-panel = ["dep:graph-inspector"]

[dependencies]
graph-inspector = { path = "../coordinode-studio/bridge", optional = true, features = ["panel"] }
```

3. Register the service on the test web router. The store callback must
   synchronously pass the open `coordinode_embed::Database` by reference
   to the supplied closure. The service runs the callback on a blocking thread.
   Apply the host's access checks around the resulting router.

```rust
#[cfg(feature = "graph-panel")]
let routes = routes.add_service(graph_inspector::service(move |work| store.inspect(work)));
let router = routes.into_axum_router().layer(tonic_web::GrpcWebLayer::new());
#[cfg(feature = "graph-panel")]
let router = graph_inspector::mount_panel(router, &ui, "Local test");
let router = router.fallback_service(tower_http::services::ServeDir::new(ui));
```

4. Build the host with `--features graph-panel`. Serve a Quasar SPA with
   Material Icons and an `index.html` containing a closing `</head>` tag.
   The helper injects the panel at `/` and `/index.html` and serves assets
   under `/__graph/`. Inspector RPCs use the same origin. The bridge limits
   query results to 500 rows and 4 MiB.

### Display application types

When multiple record types share a storage label, register
`graph_inspector::service_with_node_types(run, resolve)` in place of
`service(run)`. The resolver receives a `ProjectedNode` for each returned
node. Use its `label`, `text(key)` and `integer(key)` to read the record and
decode its type with the host's own enum. Return `Some(NodeType { property:
"category".into(), name: "Customer".into() })` for a known category and
`None` to keep the stored label and value.

Return whole nodes in the query. The panel uses these names for styling,
filtering and facts. **Link record** uses the middle node's type when its
caption field is empty or matches the type property. Select another field
to override it. The table, schema, Cypher and property editor retain the
original data.

## Development

To try a local component build, run `npm run pack:component` here and
install the resulting `.tgz` from `dist` in the host app with npm.

The Quasar CLI application starts at `src/App.vue`. Its router mounts
`src/pages/BrowserPage.vue` inside the main layout. The page and the embedded
entry use the same components, composables, graph model and Pinia store.
The package exports come from `src/index.ts`.

| Command | Output |
| --- | --- |
| `npm run generate` | protobuf-ts clients in `src/protos` and a descriptor set in `.generated` |
| `npm run typecheck` | Generated clients, Quasar types and Vue type checks |
| `npm run build` | Standalone SPA in `dist/spa` |
| `npm run e2e:language` | Chromium tests against `npm run preview` with a binary gRPC-Web fixture |
| `npm run build:component` | Installable component directory in `dist/component` |
| `npm run pack:component` | npm archive in `dist` |
| `npm run build:panel` | Panel script, language worker and stylesheet in `dist/panel` for the Rust bridge |

Edit contracts at their source. Client generation uses the `contracts`
submodule and `bridge/inspect.proto`. The app and component build commands
run generation before type checking. Run `npm run generate` again after
changing contracts during a dev session.

## Releases

On pushes to `main`, [Release Please](https://github.com/googleapis/release-please)
collects changes in a single PR titled `chore: release vX.Y.Z`. It updates
the changelog, package version, lockfile and release manifest. Use Conventional
Commits in the PR title and body, which become the squash commit on `main`.
The same rules apply before 1.0.

| Change | Version bump |
| --- | --- |
| `fix`, `perf`, `refactor`, `revert` | Patch |
| `feat` | Minor |
| `!` after the type or scope, or a `BREAKING CHANGE:` footer | Major |

Routine CI, documentation, build, style, test and maintenance changes
alone do not trigger a release. The largest applicable bump wins.

Merge the release PR to create the GitHub release and its `vX.Y.Z` tag.
Only when Release Please creates a release does `publish.yml` run CI on
the tagged commit for publication. CI tests the browser, builds the app,
panel and Rust bridge, and checks the package exports after a clean install.
The publish job verifies the package name and version against the tag and
publishes that same tarball with provenance through npm trusted publishing
(OIDC, GitHub environment `release`).

## Verify

`npm run build` generates the RPC clients, checks types and bundles the app.
Run `npm run check` for the unit tests. Install Chromium with
`npx playwright install chromium` and serve the build with
`npm run preview` at `http://127.0.0.1:28181`.

Use the local proxy above and a fresh test database with a `default`
namespace. Seed it once using grpcurl.

```sh
grpcurl -plaintext -H 'x-coordinode-namespace: default' -protoset .generated/cypher.bin \
  -d @ 127.0.0.1:27480 coordinode.v1.query.CypherService/ExecuteCypher <<'JSON'
{
  "query": "CREATE (a:Person {name:'Ada'}), (b:Project {name:'Atlas', count:9007199254740993, ok:true, ratio:1.75, observed:$time}), (c:Person {name:'Sam'}), (a)-[:OWNS {since:2024}]->(b), (c)-[:BUILDS]->(b)",
  "parameters": {"time":{"timestampValue":{"unixMicros":"1789000000000000"}}}
}
JSON
```

Run `npm run e2e` for the standalone tests. To exercise a running test panel
separately, run `BROWSER_TEST_EMBEDDED=http://127.0.0.1:8080 npm run e2e -- --grep embedded`
with its origin. These tests write data. Discard the test database afterwards.
Use `npm run clean` to remove generated clients, builds and test output.

Run `npm run e2e:workbench` with `BROWSER_TEST_EMBEDDED` pointing to a
disposable writable panel to test paging, schema direction, DDL, snapshots
and source tracing. For a disposable disk-backed panel with text indexing,
use the same environment variable and run
`npx playwright test tests/fulltext.spec.ts --workers=1` to exercise index
creation, quoting and vector ranking with a text filter.

For a CPU-only grouping benchmark run
`node --import tsx scripts/benchmark-scene.mjs 100000 4`. The arguments
select node count and outgoing edges per node.

## Funding

[Donate to Structured World](https://sw.foundation/donate?repo=structured-world%2Fcoordinode-studio)
to support open source development.

## License

CoordiNode Studio is licensed under [Apache-2.0](LICENSE).

Contributions are accepted under the [Structured World Contributor License Agreement](https://sw.foundation/cla); see [CONTRIBUTING.md](CONTRIBUTING.md).
