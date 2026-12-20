import type { Waypoint, WaypointEdge, Tour } from "./types";

export const INITIAL_WAYPOINTS: Waypoint[] = [
  {
    id: "w01",
    label: "Developers need mental models, not just code",
    type: "User Need",
    description:
      "Reading code can show what a system does without explaining why it exists, how its parts fit together, or where the risks are. Cognitive Tours helps people record and navigate that understanding.",
    position: { x: 282.06, y: 326 },
  },
  {
    id: "w02",
    label: "Waypoints",
    type: "Feature",
    description:
      "A waypoint marks something meaningful to understand, such as a user need, decision, code component, test, risk, or open question. Waypoints are the nodes of the map and can be linked to related artifacts.",
    position: { x: 657.43, y: 334.75 },
  },
  {
    id: "w03",
    label: "Tours",
    type: "Feature",
    description:
      "A tour is an ordered path through waypoints. Its author can add a narrative at each stop to guide a reader toward the next one, while each waypoint remains useful outside the tour.",
    position: { x: 948.38, y: 220.5 },
  },
  {
    id: "w04",
    label: "Local state only for the original MVP",
    type: "ADR",
    description:
      "The original MVP kept data in React state and lost it on refresh to validate the concept before adding persistence. This decision was superseded: the app now uses SQLite with Prisma locally and Turso in production.",
    notes:
      "Historical decision: docs/adr/002-local-state-for-mvp.md. Its replacement: docs/adr/003-use-turso.md.",
    position: { x: 12, y: 12 },
  },
  {
    id: "w05",
    label: "React Flow for graph visualization",
    type: "ADR",
    description:
      "React Flow provides the interactive graph canvas, including draggable nodes, connections, pan, and zoom. The optional Arrange map action uses ELK to position waypoints; React Flow still draws the connections.",
    notes: "Full decision record: docs/adr/001-use-react-flow.md",
    position: { x: 592.06, y: 620 },
  },
  {
    id: "w06",
    label: "CognitiveToursApp — root state component",
    type: "Code Component",
    description:
      "CognitiveToursApp holds the map, selection, and active-tour state in the browser. It coordinates edits, persistence, and the graph, tour, and waypoint panels.",
    filePath: "app/components/CognitiveToursApp.tsx",
    position: { x: 282.06, y: 757.79 },
  },
  {
    id: "w07",
    label: "WaypointGraph — React Flow canvas",
    type: "Code Component",
    description:
      "WaypointGraph renders the interactive map with React Flow. Waypoints appear as typed nodes with connection handles; the graph also displays the current tour stop and its narrative bubble.",
    filePath: "app/components/WaypointGraph.tsx",
    position: { x: 902.06, y: 873.29 },
  },
  {
    id: "w08",
    label: "WaypointDetail — right panel",
    type: "Code Component",
    description:
      "WaypointDetail shows the selected waypoint's type, description, notes, and linked artifact when available. It also offers editing and deletion; during a tour it shows the current stop.",
    filePath: "app/components/WaypointDetail.tsx",
    position: { x: 592.06, y: 763 },
  },
  {
    id: "w09",
    label: "Tour navigation acceptance test",
    type: "Test",
    description:
      "The Playwright tour-bubble tests exercise the current stop, its narrative, Prev and Next navigation, and ending a tour.",
    notes: "Tests: tests/tour-bubble.spec.ts.",
    filePath: "tests/tour-bubble.spec.ts",
    position: { x: 1212.06, y: 202.5 },
  },
  {
    id: "w10",
    label: "Graph becomes too dense to navigate",
    type: "Risk",
    description:
      "As a map grows, overlapping waypoints and crossing connections can make it harder to read. Search, filters, automatic room-making, and the optional Arrange map action help, but arranging nodes does not eliminate every crossing.",
    position: { x: 572, y: 20.75 },
  },
  {
    id: "w11",
    label: "Check project guidance before changing code",
    type: "AI Instruction",
    description:
      "Agents working in this repository should consult AGENTS.md and the applicable project guidance and feature documents before making changes. The project constitution favors simple, incremental work.",
    position: { x: 292, y: 12 },
  },
  {
    id: "w13",
    label: "Waypoints and Tours are Universal",
    type: "Feature",
    description:
      "Waypoints and tours can describe more than source code: they can connect needs, decisions, risks, and other meaningful artifacts. The format supports different kinds of guided understanding.",
    position: { x: 1212.06, y: 345.5 },
  },
  {
    id: "w12",
    label: "How should tour layout balance the mental map?",
    type: "Open Question",
    description:
      "An open design question is whether tours should have their own layout for a clearer path, or keep the positions people recognize from the full map.",
    position: { x: 882, y: 12 },
  },
  {
    id: "w-1797746959181-yfg11z",
    label: "App entry point",
    type: "Code Component",
    description:
      "This is the Next.js page entry for the app. It renders CognitiveToursApp, where the interactive map experience is assembled; follow that component to see how UI state and the major panels are coordinated.",
    notes: "Description drafted with Copilot's help, Dec 19.",
    filePath: "app/page.tsx",
    position: { x: 12, y: 766.54 },
  },
  {
    id: "w-1797746959182-11pkwd",
    label: "Waypoint, Edge, and Tour types",
    type: "Code Component",
    description:
      "These TypeScript interfaces define the in-memory shapes used throughout the app: Waypoint, WaypointEdge, Tour, TourStop, and AppState. They make explicit what map records and guided sequences contain before API mappers and components work with them.",
    notes: "Description drafted with Copilot's help, Dec 19.",
    filePath: "app/lib/types.ts",
    position: { x: 902.06, y: 554.25 },
  },
  {
    id: "w-1797746959183-p4zd6e",
    label: "Database adapters — SQLite locally, Turso in production",
    type: "Code Component",
    description:
      "This file creates the Prisma client. In production (NODE_ENV=production), it requires TURSO_DATABASE_URL and uses the libSQL adapter; in development and tests, it uses DATABASE_URL with local SQLite. The explicit environment check keeps local and test runs from selecting Turso just because its URL is present.",
    notes: "Description drafted with Copilot's help, Dec 19.",
    filePath: "app/lib/db.ts",
    position: { x: 1212.06, y: 530.42 },
  },
  {
    id: "w-1797746959184-idoy1t",
    label: "Map data API — load and seed",
    type: "Code Component",
    description:
      "GET /api/data is the app’s bulk-load path. When seeding is enabled and the database has no waypoints, it creates the initial waypoints, edges, and tours; it then returns the persisted collections through the database mappers.",
    notes: "Description drafted with Copilot's help, Dec 19.",
    filePath: "app/api/data/route.ts",
    position: { x: 902.06, y: 411.25 },
  },
  {
    id: "w-1797747414334-jv5vc6",
    label: "JSON backup import — validated preview and explicit apply",
    type: "Feature",
    description:
      "The import interface reads and validates a JSON backup, then previews what will be added or skipped. The user must confirm the import and can explicitly select changed tours for replacement; if the map changes, the preview is refreshed before retrying.",
    notes: "Description drafted with Copilot’s help, Dec 20, 2026.",
    filePath: "app/components/ImportMap.tsx",
    position: { x: 592.06, y: 508.5 },
  },
  {
    id: "w-1797747414335-1or8qy",
    label: "JSON import preview and confirmation tests",
    type: "Test",
    description:
      "These Playwright tests check the import interface using mocked API responses. They cover preview and confirmation, retrying after an error, skipped records, and refreshing a stale preview.",
    notes: "Description drafted with Copilot’s help, Dec 20, 2026.",
    filePath: "tests/import-map.spec.ts",
    position: { x: 282.06, y: 502.17 },
  },
  {
    id: "w-1797762293474-q1sgp8",
    label: "Arrange map with ELK",
    type: "Feature",
    description:
      "Arrange map uses ELK’s layered algorithm to calculate left-to-right positions for the full map, including filtered-out waypoints. The app saves the positions with a recovery snapshot so the arrangement can be undone if positions have not since changed. React Flow still draws the connections, which may cross.",
    notes: "Description drafted with Copilot’s help, Dec 20, 2026.",
    filePath: "app/lib/elk-layout.ts",
    position: { x: 596.04, y: 900.29 },
  },
  {
    id: "w-1797762293475-x96cpr",
    label: "ELK layout and arrange-map tests",
    type: "Test",
    description:
      "These tests check ELK layout for connected, cyclic and disconnected graphs, including waypoint overlap and a simple crossing case. They also exercise the Arrange map action and its interaction with the saved map and undo.",
    notes: "Description drafted with Copilot’s help, Dec 20, 2026.",
    filePath: "tests/elk-layout.spec.ts",
    position: { x: 282.06, y: 900.79 },
  },
];

export const INITIAL_EDGES: WaypointEdge[] = [
  { id: "e01", source: "w01", target: "w02", label: "supported by" },
  { id: "e02", source: "w01", target: "w03", label: "supported by" },
  { id: "e03", source: "w02", target: "w03", label: "sequenced in" },
  { id: "e04", source: "w05", target: "w07", label: "leads to" },
  { id: "e05", source: "w06", target: "w07", label: "uses" },
  { id: "e06", source: "w06", target: "w08", label: "uses" },
  { id: "e07", source: "w03", target: "w09", label: "validated by" },
  { id: "e08", source: "w10", target: "w12", label: "raises" },
  { id: "e09", source: "w01", target: "w13", label: "supported by" },
  { id: "e10", source: "w02", target: "w13", label: "exemplifies" },
  { id: "e11", source: "w03", target: "w13", label: "exemplifies" },
  {
    id: "e-1797747089238-vtlw8f",
    source: "w-1797746959181-yfg11z",
    target: "w06",
    label: "renders",
  },
  {
    id: "e-1797747089239-qqrxnq",
    source: "w02",
    target: "w-1797746959182-11pkwd",
    label: "implemented by",
  },
  {
    id: "e-1797747089240-chhq21",
    source: "w06",
    target: "w-1797746959182-11pkwd",
    label: "uses",
  },
  {
    id: "e-1797747089241-2f2tos",
    source: "w-1797746959182-11pkwd",
    target: "w-1797746959183-p4zd6e",
    label: "stored by",
  },
  {
    id: "e-1797747089242-s938xu",
    source: "w06",
    target: "w-1797746959184-idoy1t",
    label: "uses",
  },
  {
    id: "e-1797747089243-icfmec",
    source: "w-1797746959184-idoy1t",
    target: "w-1797746959183-p4zd6e",
    label: "uses",
  },
  {
    id: "e-1797747481138-dg3tlj",
    source: "w06",
    target: "w-1797747414334-jv5vc6",
    label: "uses",
  },
  {
    id: "e-1797747481139-59moof",
    source: "w-1797747414334-jv5vc6",
    target: "w-1797746959182-11pkwd",
    label: "uses",
  },
  {
    id: "e-1797747481140-pwmeab",
    source: "w-1797747414335-1or8qy",
    target: "w-1797747414334-jv5vc6",
    label: "validates",
  },
  {
    id: "e-1797762413480-r2sv9e",
    source: "w06",
    target: "w-1797762293474-q1sgp8",
    label: "coordinates",
  },
  {
    id: "e-1797762413481-4g4zvk",
    source: "w-1797762293474-q1sgp8",
    target: "w07",
    label: "uses measurements from",
  },
  {
    id: "e-1797762413482-dvmx7v",
    source: "w-1797762293475-x96cpr",
    target: "w-1797762293474-q1sgp8",
    label: "validates",
  },
];

export const INITIAL_TOURS: Tour[] = [
  {
    id: "t01",
    name: "New Developer Orientation",
    description:
      "Start with the need behind Cognitive Tours, then explore its waypoints, tours, and the interface that brings them together.",
    stops: [
      {
        waypointId: "w01",
        narrative:
          "Start by seeing how a waypoint makes some of that understanding explicit.",
      },
      {
        waypointId: "w02",
        narrative: "A tour can connect several such places into a guided path.",
      },
      {
        waypointId: "w03",
        narrative: "Next, look at the canvas that keeps those stops in view.",
      },
      {
        waypointId: "w07",
        narrative:
          "The map shows where a stop sits; its detail panel explains it.",
      },
      {
        waypointId: "w08",
        narrative:
          "The tour's navigation can also be checked by automated tests.",
      },
      {
        waypointId: "w09",
        narrative:
          "Try a tour of your own to see what understanding you want to record.",
      },
    ],
  },
  {
    id: "t02",
    name: "Why Waypoints and Tours Exist",
    description:
      "Explore why waypoints and tours help people build and share understanding, and an open question about keeping maps readable.",
    stops: [
      {
        waypointId: "w01",
        narrative:
          "The need to understand a project reaches beyond its source code.",
      },
      {
        waypointId: "w13",
        narrative:
          "A waypoint gives one meaningful place on that broader map a home.",
      },
      {
        waypointId: "w02",
        narrative:
          "A set of places is not yet a story; a tour adds a sequence.",
      },
      {
        waypointId: "w03",
        narrative:
          "As the shared map grows, following those stories can become harder.",
      },
      {
        waypointId: "w10",
        narrative:
          "One open question is how a tour's layout should relate to the full map.",
      },
      {
        waypointId: "w12",
        narrative:
          "The balance between a clear path and a familiar map is still worth exploring.",
      },
    ],
  },
  {
    id: "t-1797762569150-ac3dbt",
    name: "Repository Walkthrough",
    description:
      "Explore how Cognitive Tours moves from the app entry point through browser state, map data, persistence, the graph, and tests. Intended for contributors getting oriented in the repository.\n\nStop narratives 1–10 and tour description drafted with Copilot’s help, Dec 20, 2026.",
    stops: [
      {
        waypointId: "w-1797746959181-yfg11z",
        narrative:
          "The page delegates to the component that coordinates the interactive experience.",
      },
      {
        waypointId: "w06",
        narrative:
          "To follow the state this component manages, start with the shapes of the map’s records.",
      },
      {
        waypointId: "w-1797746959182-11pkwd",
        narrative:
          "These are the app’s in-memory shapes; next, see how the server connects to persistent storage.",
      },
      {
        waypointId: "w-1797746959183-p4zd6e",
        narrative:
          "With the database client in place, the data API loads the map and seeds it when appropriate.",
      },
      {
        waypointId: "w-1797746959184-idoy1t",
        narrative:
          "Bulk loading reads the current map; importing a backup is a separate, reviewed way to bring in data.",
      },
      {
        waypointId: "w-1797747414334-jv5vc6",
        narrative:
          "Once map data is available, the graph gives readers a way to explore it.",
      },
      {
        waypointId: "w07",
        narrative:
          "The graph is where the map can be explored; selecting a stop opens its explanation in the right panel.",
      },
      {
        waypointId: "w08",
        narrative:
          "The detail panel explains individual waypoints; Arrange map uses ELK to position the whole map.",
      },
      {
        waypointId: "w-1797762293474-q1sgp8",
        narrative:
          "Layout is one part of the experience; the next test checks how a reader moves through a tour.",
      },
      {
        waypointId: "w09",
        narrative:
          "Use this test as a starting point for tracing tour behavior, then explore the related components and other tests.",
      },
    ],
  },
];
